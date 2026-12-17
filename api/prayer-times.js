const express = require("express");
const router = express.Router();

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const FAJR_ANGLE = 18;
const ISHA_ANGLE = 17;
const HANAfi_ASR_FACTOR = 2;

function getDateInTimezone(timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getTimezoneOffset(date, timeZone) {
  const [year, month, day] = date.split("-").map(Number);
  const instant = new Date(Date.UTC(year, month - 1, day, 12));
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const localAsUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second)
  );
  return (localAsUtc - instant.getTime()) / 60000;
}

function getSolarPosition(date) {
  const [year, month, day] = date.split("-").map(Number);
  const dayOfYear = Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 0)) / 86400000);
  const gamma = 2 * Math.PI / 365 * (dayOfYear - 1);
  const equationOfTime = 229.18 * (
    0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma)
  );
  const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  return { equationOfTime, declination };
}

function getHourAngle(latitude, declination, altitude) {
  const lat = latitude * DEG_TO_RAD;
  const cosHourAngle = (Math.sin(altitude * DEG_TO_RAD) - Math.sin(lat) * Math.sin(declination))
    / (Math.cos(lat) * Math.cos(declination));
  if (cosHourAngle < -1 || cosHourAngle > 1) return null;
  return Math.acos(cosHourAngle) * RAD_TO_DEG;
}

function formatTime(hours) {
  const minutes = ((Math.round(hours * 60) % 1440) + 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function isValidDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

router.get("/", (req, res) => {
  const latitude = Number(req.query.latitude);
  const longitude = Number(req.query.longitude);
  const timeZone = req.query.timezone || "Asia/Dhaka";

  if (req.query.latitude === undefined || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return res.status(400).json({ status: false, message: "A valid latitude between -90 and 90 is required" });
  }
  if (req.query.longitude === undefined || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ status: false, message: "A valid longitude between -180 and 180 is required" });
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return res.status(400).json({ status: false, message: "A valid IANA timezone is required" });
  }

  const date = req.query.date || getDateInTimezone(timeZone);
  if (!isValidDate(date)) {
    return res.status(400).json({ status: false, message: "Date must be a valid YYYY-MM-DD date" });
  }

  const { equationOfTime, declination } = getSolarPosition(date);
  const timezoneOffset = getTimezoneOffset(date, timeZone) / 60;
  const solarNoon = 12 + timezoneOffset - longitude / 15 - equationOfTime / 60;
  const sunriseAngle = getHourAngle(latitude, declination, -0.833);
  const fajrAngle = getHourAngle(latitude, declination, -FAJR_ANGLE);
  const ishaAngle = getHourAngle(latitude, declination, -ISHA_ANGLE);
  const asrAltitude = Math.atan(1 / (HANAfi_ASR_FACTOR + Math.tan(Math.abs(latitude * DEG_TO_RAD - declination)))) * RAD_TO_DEG;
  const asrAngle = getHourAngle(latitude, declination, asrAltitude);

  if ([sunriseAngle, fajrAngle, ishaAngle, asrAngle].some(angle => angle === null)) {
    return res.status(422).json({ status: false, message: "Prayer times cannot be calculated for this location and date" });
  }

  res.json({
    status: true,
    data: {
      date,
      location: { latitude, longitude, timezone: timeZone },
      method: { name: "Generic", fajrAngle: FAJR_ANGLE, ishaAngle: ISHA_ANGLE, asr: "Hanafi" },
      times: {
        fajr: formatTime(solarNoon - fajrAngle * 4 / 60 - equationOfTime / 60 + equationOfTime / 60),
        sunrise: formatTime(solarNoon - sunriseAngle * 4 / 60),
        dhuhr: formatTime(solarNoon + 1 / 60),
        asr: formatTime(solarNoon + asrAngle * 4 / 60),
        maghrib: formatTime(solarNoon + sunriseAngle * 4 / 60),
        isha: formatTime(solarNoon + ishaAngle * 4 / 60)
      }
    }
  });
});

module.exports = router;
