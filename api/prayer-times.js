const express = require("express");
const router = express.Router();

const FAJR_ANGLE = 18;
const ISHA_ANGLE = 17;
const ASR_SHADOW_FACTOR = 2;
const SUNRISE_SUNSET_ALTITUDE = -0.833;
const MINUTES_PER_DAY = 1440;
const DEG_TO_RAD = Math.PI / 180;

function getDateInTimezone(timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getTimezoneOffset(date, timezone) {
  const [year, month, day] = date.split("-").map(Number);
  const utcNoon = Date.UTC(year, month - 1, day, 12);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });

  let timestamp = utcNoon;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const values = Object.fromEntries(
      formatter.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value])
    );
    const localAsUtc = Date.UTC(
      Number(values.year), Number(values.month) - 1, Number(values.day),
      Number(values.hour), Number(values.minute), Number(values.second)
    );
    const offset = (localAsUtc - timestamp) / 60000;
    timestamp = utcNoon - offset * 60000;
  }
  return (timestamp - utcNoon) / 60000;
}

function solarPosition(julianDate) {
  const century = (julianDate - 2451545) / 36525;
  const meanLongitude = (280.46646 + century * (36000.76983 + century * 0.0003032)) % 360;
  const meanAnomaly = (357.52911 + century * (35999.05029 - 0.0001537 * century)) * DEG_TO_RAD;
  const eccentricity = 0.016708634 - century * (0.000042037 + 0.0000001267 * century);
  const equationOfCenter = (
    Math.sin(meanAnomaly) * (1.914602 - century * (0.004817 + 0.000014 * century)) +
    Math.sin(2 * meanAnomaly) * (0.019993 - 0.000101 * century) +
    Math.sin(3 * meanAnomaly) * 0.000289
  );
  const omega = (125.04 - 1934.136 * century) * DEG_TO_RAD;
  const apparentLongitude = (meanLongitude + equationOfCenter - 0.00569 - 0.00478 * Math.sin(omega)) * DEG_TO_RAD;
  const meanObliquity = 23 + (26 + (21.448 - century * (46.815 + century * (0.00059 - century * 0.001813))) / 60) / 60;
  const obliquity = (meanObliquity + 0.00256 * Math.cos(omega)) * DEG_TO_RAD;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(apparentLongitude));
  const y = Math.tan(obliquity / 2) ** 2;
  const equationOfTime = 4 / DEG_TO_RAD * (
    y * Math.sin(2 * meanLongitude * DEG_TO_RAD) -
    2 * eccentricity * Math.sin(meanAnomaly) +
    4 * eccentricity * y * Math.sin(meanAnomaly) * Math.cos(2 * meanLongitude * DEG_TO_RAD) -
    0.5 * y * y * Math.sin(4 * meanLongitude * DEG_TO_RAD) -
    1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly)
  );

  return { declination, equationOfTime };
}

function hourAngle(latitude, declination, altitude) {
  const lat = latitude * DEG_TO_RAD;
  const sinAltitude = Math.sin(altitude * DEG_TO_RAD);
  const cosine = (sinAltitude - Math.sin(lat) * Math.sin(declination)) /
    (Math.cos(lat) * Math.cos(declination));

  if (!Number.isFinite(cosine) || cosine < -1 || cosine > 1) {
    return null;
  }
  return Math.acos(cosine) / DEG_TO_RAD;
}

function formatTime(minutes) {
  const roundedMinutes = ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(roundedMinutes / 60)).padStart(2, "0")}:${String(roundedMinutes % 60).padStart(2, "0")}`;
}

function calculatePrayerTimes(date, latitude, longitude, timezone) {
  const timezoneOffset = getTimezoneOffset(date, timezone);
  const [year, month, day] = date.split("-").map(Number);
  const julianDate = (Date.UTC(year, month - 1, day, 12) - timezoneOffset * 60000) / 86400000 + 2440587.5;
  const { declination, equationOfTime } = solarPosition(julianDate);
  const solarNoon = 720 - 4 * longitude - equationOfTime + timezoneOffset;
  const asrAltitude = Math.atan(1 / (ASR_SHADOW_FACTOR + Math.tan(Math.abs(latitude * DEG_TO_RAD - declination)))) / DEG_TO_RAD;
  const sunriseAngle = hourAngle(latitude, declination, SUNRISE_SUNSET_ALTITUDE);
  const fajrAngle = hourAngle(latitude, declination, -FAJR_ANGLE);
  const asrAngle = hourAngle(latitude, declination, asrAltitude);
  const ishaAngle = hourAngle(latitude, declination, -ISHA_ANGLE);

  if ([sunriseAngle, fajrAngle, asrAngle, ishaAngle].some(angle => angle === null)) {
    return null;
  }

  return {
    fajr: formatTime(solarNoon - fajrAngle * 4),
    sunrise: formatTime(solarNoon - sunriseAngle * 4),
    dhuhr: formatTime(solarNoon + 1),
    asr: formatTime(solarNoon + asrAngle * 4),
    maghrib: formatTime(solarNoon + sunriseAngle * 4),
    isha: formatTime(solarNoon + ishaAngle * 4)
  };
}

router.get("/", (req, res) => {
  const { latitude, longitude, timezone, date } = req.query;
  const lat = typeof latitude === "string" && latitude.trim() !== "" ? Number(latitude) : NaN;
  const lon = typeof longitude === "string" && longitude.trim() !== "" ? Number(longitude) : NaN;

  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return res.status(400).json({ status: false, message: "Valid latitude and longitude are required" });
  }
  if (typeof timezone !== "string" || timezone.trim() === "") {
    return res.status(400).json({ status: false, message: "A valid IANA timezone is required" });
  }
  if (date !== undefined && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)) {
    return res.status(400).json({ status: false, message: "Date must be a valid YYYY-MM-DD value" });
  }

  let localDate;
  try {
    localDate = date || getDateInTimezone(timezone);
  } catch (error) {
    return res.status(400).json({ status: false, message: "A valid IANA timezone is required" });
  }

  const prayerTimes = calculatePrayerTimes(localDate, lat, lon, timezone);
  if (!prayerTimes) {
    return res.status(422).json({ status: false, message: "Prayer times cannot be calculated for this location and date" });
  }

  return res.json({
    status: true,
    data: {
      date: localDate,
      timezone,
      method: "Hanafi",
      calculation: { fajrAngle: FAJR_ANGLE, ishaAngle: ISHA_ANGLE, asrShadowFactor: ASR_SHADOW_FACTOR },
      prayerTimes
    }
  });
});

module.exports = router;
