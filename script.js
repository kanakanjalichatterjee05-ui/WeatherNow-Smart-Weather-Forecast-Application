/* WeatherNow – script.js
   Uses Open-Meteo (no API key). All weather values come from the API. */

const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";

// ---------- App state ----------
let currentPlace = null;   // { name, country, lat, lon }
let weatherData = null;    // last API response (reused when changing unit)
let unit = localStorage.getItem("wn_unit") || "C";
let recent = JSON.parse(localStorage.getItem("wn_recent") || "[]");
let favourites = JSON.parse(localStorage.getItem("wn_fav") || "[]");

// ---------- Helpers to find page elements ----------
const $ = (id) => document.getElementById(id);

// ---------- Weather code -> description and icon ----------
// Open-Meteo returns a number (WMO code). These tables turn it into text and emoji.
const WEATHER_CODES = {
  0: ["Clear sky", "☀️"], 1: ["Mainly clear", "🌤️"], 2: ["Partly cloudy", "⛅"], 3: ["Overcast", "☁️"],
  45: ["Fog", "🌫️"], 48: ["Rime fog", "🌫️"],
  51: ["Light drizzle", "🌦️"], 53: ["Drizzle", "🌦️"], 55: ["Heavy drizzle", "🌧️"],
  56: ["Freezing drizzle", "🌧️"], 57: ["Freezing drizzle", "🌧️"],
  61: ["Light rain", "🌦️"], 63: ["Rain", "🌧️"], 65: ["Heavy rain", "🌧️"],
  66: ["Freezing rain", "🌧️"], 67: ["Freezing rain", "🌧️"],
  71: ["Light snow", "🌨️"], 73: ["Snow", "❄️"], 75: ["Heavy snow", "❄️"], 77: ["Snow grains", "❄️"],
  80: ["Rain showers", "🌦️"], 81: ["Rain showers", "🌧️"], 82: ["Violent showers", "🌧️"],
  85: ["Snow showers", "🌨️"], 86: ["Heavy snow showers", "🌨️"],
  95: ["Thunderstorm", "⛈️"], 96: ["Thunderstorm with hail", "⛈️"], 99: ["Thunderstorm with hail", "⛈️"]
};
function getWeatherDescription(code) {
  return WEATHER_CODES[code] ? WEATHER_CODES[code][0] : "Unknown";
}
function getWeatherIcon(code, isDay = 1) {
  if (code === 0 && !isDay) return "🌙";
  if (code === 1 && !isDay) return "🌙";
  return WEATHER_CODES[code] ? WEATHER_CODES[code][1] : "🌡️";
}

// ---------- Small formatting helpers ----------
// Show "--" instead of undefined/NaN when a value is missing.
function safe(value, suffix = "", digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "--";
  return Number(value).toFixed(digits) + suffix;
}
function convertTemperature(celsius) {
  if (celsius === null || celsius === undefined) return null;
  return unit === "F" ? celsius * 9 / 5 + 32 : celsius;
}
function temp(celsius) {
  const t = convertTemperature(celsius);
  return t === null ? "--" : Math.round(t) + "°";
}
function windDirectionText(deg) {
  if (deg === null || deg === undefined) return "--";
  const names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return names[Math.round(deg / 45) % 8] + " (" + Math.round(deg) + "°)";
}
// API times look like "2026-12-02T14:30" (already in the city's local time).
function formatTime(iso) {
  if (!iso) return "--";
  const [h, m] = iso.slice(11, 16).split(":").map(Number);
  return ((h % 12) || 12) + ":" + String(m).padStart(2, "0") + " " + (h >= 12 ? "PM" : "AM");
}
function dateFromIso(iso) {
  const [y, mo, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, mo - 1, d);
}
function formatDay(iso, long) {
  return dateFromIso(iso).toLocaleDateString("en-US", { weekday: long ? "long" : "short" });
}
function formatDate(iso) {
  return dateFromIso(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ---------- Show / hide messages ----------
function showLoading(on) { $("loading").hidden = !on; }
function showError(msg) {
  $("error").textContent = msg;
  $("error").hidden = false;
  $("welcome").hidden = true;
}
function clearError() { $("error").hidden = true; }

// ---------- 1. Search a city by name ----------
async function getCoordinates(query) {
  const url = `${GEO_URL}?name=${encodeURIComponent(query)}&count=5&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("API");
  const data = await res.json();
  return data.results || [];
}

async function searchCity() {
  const query = $("cityInput").value.trim();
  clearError();
  $("suggestions").hidden = true;
  if (!query) { showError("Please type a city name first."); return; }
  showLoading(true);
  try {
    const places = await getCoordinates(query);
    showLoading(false);
    if (places.length === 0) {
      showError(`Sorry, we couldn't find "${query}". Check the spelling and try again.`);
    } else if (places.length === 1) {
      selectPlace(places[0]);
    } else {
      showSuggestions(places); // let the user pick the right city
    }
  } catch (err) {
    showLoading(false);
    showError("Network problem. Please check your internet connection and try again.");
  }
}

function showSuggestions(places) {
  const list = $("suggestions");
  list.innerHTML = "";
  places.forEach((p) => {
    const li = document.createElement("li");
    li.textContent = [p.name, p.admin1, p.country].filter(Boolean).join(", ");
    li.addEventListener("click", () => { list.hidden = true; selectPlace(p); });
    list.appendChild(li);
  });
  list.hidden = false;
}

function selectPlace(p) {
  $("cityInput").value = "";
  loadWeather({ name: p.name, country: p.country || "", lat: p.latitude, lon: p.longitude });
}

// ---------- 2. Fetch weather for coordinates ----------
async function fetchWeather(lat, lon) {
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m",
    hourly: "temperature_2m,weather_code,precipitation_probability,wind_speed_10m,visibility,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max",
    timezone: "auto",
    forecast_days: 5
  });
  const res = await fetch(`${WEATHER_URL}?${params}`);
  if (!res.ok) throw new Error("API");
  const data = await res.json();
  if (!data.current || !data.daily || !data.hourly) throw new Error("API");
  return data;
}

async function loadWeather(place) {
  clearError();
  showLoading(true);
  try {
    weatherData = await fetchWeather(place.lat, place.lon);
    currentPlace = place;
    addRecent(place);
    $("welcome").hidden = true;
    renderAll();
  } catch (err) {
    // Do not show old or fake data when a request fails
    $("weather").hidden = true;
    const offline = !navigator.onLine || err instanceof TypeError;
    showError(offline
      ? "Network problem. Please check your internet connection and try again."
      : "The weather service had a problem. Please try again in a moment.");
  }
  showLoading(false);
}

// ---------- 3. Display the data ----------
function renderAll() {
  displayCurrentWeather();
  displayHourlyForecast();
  displayDailyForecast();
  renderChips();
  $("weather").hidden = false;
  $("updated").textContent = "Last updated: " + new Date().toLocaleTimeString();
}

function displayCurrentWeather() {
  const c = weatherData.current;
  const d = weatherData.daily;
  const label = [currentPlace.name, currentPlace.country].filter(Boolean).join(", ");
  $("cityName").textContent = label;
  $("localTime").textContent = formatDay(c.time, true) + ", " + formatDate(c.time) + " · Local time " + formatTime(c.time);
  $("icon").textContent = getWeatherIcon(c.weather_code, c.is_day);
  $("temp").textContent = temp(c.temperature_2m) + unit;
  $("condition").textContent = getWeatherDescription(c.weather_code);
  $("feels").textContent = "Feels like " + temp(c.apparent_temperature) + unit;
  $("minmax").textContent = `Min ${temp(d.temperature_2m_min[0])}${unit} · Max ${temp(d.temperature_2m_max[0])}${unit}`;
  $("sun").textContent = `🌅 Sunrise ${formatTime(d.sunrise[0])} · 🌇 Sunset ${formatTime(d.sunset[0])}`;

  $("humidity").textContent = safe(c.relative_humidity_2m, "%");
  $("wind").textContent = safe(c.wind_speed_10m, " km/h", 1);
  $("windDir").textContent = windDirectionText(c.wind_direction_10m);
  $("pressure").textContent = safe(c.pressure_msl, " hPa");
  $("clouds").textContent = safe(c.cloud_cover, "%");

  // Visibility only exists in the hourly data, so read the current hour
  const idx = currentHourIndex();
  const vis = weatherData.hourly.visibility ? weatherData.hourly.visibility[idx] : null;
  $("visibility").textContent = vis === null || vis === undefined ? "--" : safe(vis / 1000, " km", 1);

  setBackground(c.weather_code, c.is_day);
  updateFavButton();
}

function currentHourIndex() {
  const hourStart = weatherData.current.time.slice(0, 13) + ":00";
  const i = weatherData.hourly.time.indexOf(hourStart);
  return i === -1 ? 0 : i;
}

function displayHourlyForecast() {
  const h = weatherData.hourly;
  const start = currentHourIndex();
  const box = $("hourly");
  box.innerHTML = "";
  for (let i = start; i < Math.min(start + 24, h.time.length); i++) {
    const div = document.createElement("div");
    div.className = "hour";
    div.innerHTML =
      `<div>${i === start ? "Now" : formatTime(h.time[i])}</div>` +
      `<div class="ico">${getWeatherIcon(h.weather_code[i], h.is_day[i])}</div>` +
      `<strong>${temp(h.temperature_2m[i])}${unit}</strong>` +
      `<div>💧 ${safe(h.precipitation_probability[i], "%")}</div>` +
      `<div>💨 ${safe(h.wind_speed_10m[i], " km/h")}</div>`;
    box.appendChild(div);
  }
}

function displayDailyForecast() {
  const d = weatherData.daily;
  const box = $("daily");
  box.innerHTML = "";
  d.time.forEach((day, i) => {
    const row = document.createElement("div");
    row.className = "day";
    row.innerHTML =
      `<div><strong>${i === 0 ? "Today" : formatDay(day)}</strong><small>${formatDate(day)}</small></div>` +
      `<div class="ico">${getWeatherIcon(d.weather_code[i])}</div>` +
      `<div class="cond">${getWeatherDescription(d.weather_code[i])}<small>💧 ${safe(d.precipitation_probability_max[i], "%")}</small></div>` +
      `<div class="temps"><strong>${temp(d.temperature_2m_max[i])}${unit}</strong> / ${temp(d.temperature_2m_min[i])}${unit}</div>`;
    box.appendChild(row);
  });
}

// ---------- 4. Dynamic background ----------
function setBackground(code, isDay) {
  let cls = "bg-clear";
  if (!isDay) cls = "bg-night";
  else if ([0, 1].includes(code)) cls = "bg-clear";
  else if ([2, 3, 45, 48].includes(code)) cls = "bg-cloudy";
  else if (code >= 51 && code <= 67 || code >= 80 && code <= 82) cls = "bg-rain";
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) cls = "bg-snow";
  else if (code >= 95) cls = "bg-storm";
  if (isDay && code >= 95) cls = "bg-storm";
  document.body.classList.remove("bg-clear", "bg-cloudy", "bg-rain", "bg-storm", "bg-snow", "bg-night");
  document.body.classList.add(cls);
}

// ---------- 5. Current location ----------
function getCurrentLocation() {
  clearError();
  if (!navigator.geolocation) {
    showError("Your browser does not support location. Please search for a city instead.");
    return;
  }
  showLoading(true);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      loadWeather({ name: "Your location", country: "", lat: pos.coords.latitude, lon: pos.coords.longitude });
    },
    (err) => {
      showLoading(false);
      showError(err.code === 1
        ? "Location permission was denied. You can still search for a city above."
        : "We couldn't get your location. Please search for a city instead.");
    },
    { timeout: 10000 }
  );
}

// ---------- 6. Units, theme, recent and favourite cities ----------
function toggleUnit() {
  unit = unit === "C" ? "F" : "C";
  localStorage.setItem("wn_unit", unit);
  $("unitBtn").textContent = "°" + unit;
  if (weatherData) { // re-draw with the data we already have (no new request)
    displayCurrentWeather();
    displayHourlyForecast();
    displayDailyForecast();
  }
}

function toggleTheme() {
  const dark = document.body.classList.toggle("dark");
  localStorage.setItem("wn_theme", dark ? "dark" : "light");
  $("themeBtn").textContent = dark ? "☀️" : "🌙";
}

function samePlace(a, b) {
  return Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01;
}
function addRecent(place) {
  if (place.name === "Your location") return;
  recent = recent.filter((p) => !samePlace(p, place));
  recent.unshift(place);
  recent = recent.slice(0, 5);
  localStorage.setItem("wn_recent", JSON.stringify(recent));
}
function toggleFavourite() {
  if (!currentPlace || currentPlace.name === "Your location") return;
  const exists = favourites.some((p) => samePlace(p, currentPlace));
  favourites = exists ? favourites.filter((p) => !samePlace(p, currentPlace)) : [...favourites, currentPlace];
  localStorage.setItem("wn_fav", JSON.stringify(favourites));
  updateFavButton();
  renderChips();
}
function updateFavButton() {
  const isFav = currentPlace && favourites.some((p) => samePlace(p, currentPlace));
  $("favBtn").textContent = isFav ? "⭐" : "☆";
}
function renderChips() {
  fillChips($("recent"), "Recent:", recent);
  fillChips($("favourites"), "Favourites:", favourites);
}
function fillChips(box, title, list) {
  box.innerHTML = "";
  if (list.length === 0) return;
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = title;
  box.appendChild(label);
  list.forEach((p) => {
    const b = document.createElement("button");
    b.textContent = p.name;
    b.addEventListener("click", () => loadWeather(p));
    box.appendChild(b);
  });
}

// ---------- 7. Connect buttons to functions ----------
$("searchBtn").addEventListener("click", searchCity);
$("cityInput").addEventListener("keydown", (e) => { if (e.key === "Enter") searchCity(); });
$("locBtn").addEventListener("click", getCurrentLocation);
$("unitBtn").addEventListener("click", toggleUnit);
$("themeBtn").addEventListener("click", toggleTheme);
$("favBtn").addEventListener("click", toggleFavourite);
$("refreshBtn").addEventListener("click", () => {
  if (currentPlace) loadWeather(currentPlace);
  else showError("Search for a city first, then refresh.");
});

// ---------- 8. Start-up: restore saved preferences ----------
$("unitBtn").textContent = "°" + unit;
if (localStorage.getItem("wn_theme") === "dark") {
  document.body.classList.add("dark");
  $("themeBtn").textContent = "☀️";
}
renderChips();
       
