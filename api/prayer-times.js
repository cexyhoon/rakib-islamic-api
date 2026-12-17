const express = require("express");
const router = express.Router();

const FAJR_ANGLE = 18;
const ISHA_ANGLE = 17;
const HANAFI_ASR_SHADOW_FACTOR = 2;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

function dateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function timezoneOffsetMinutes(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const localAsUtc = Date.UTC(
    Number(values.year), Number(values.month) - 1, Number(values.day),
    Number(values.hour), Number(values.minute), Number(values.second)
  );
  return (localAsUtc - Math.floor(date.getTime() / 1000) * 1000) / MINUTE_MS;
}

function solarPosition(date) {
  const julianDay = date.getTime() / DAY_MS + 2440587.5;
  const century = (julianDay - 2451545) / 36525;
  const radians = degrees => degrees * Math.PI / 180;
  const degrees = value => value * 180 / Math.PI;
  const normalize = value => ((value % 360) + 360) % 360;

  const meanLongitude = normalize(280.46646 + century * (36000.76983 + century * 0.0003032));
  const meanAnomaly = 357.52911 + century * (35999.05029 - 0.0001537 * century);
  const eccentricity = 0.016708634 - century * (0.000042037 + 0.0000001267 * century);
  const anomalyRadians = radians(meanAnomaly);
  const equationOfCenter = Math.sin(anomalyRadians) * (1.914602 - century * (0.004817 + 0.000014 * century))
    + Math.sin(2 * anomalyRadians) * (0.019993 - 0.000101 * century)
    + Math.sin(3 * anomalyRadians) * 0.000289;
  const trueLongitude = meanLongitude + equationOfCenter;
  const omega = 125.04 - 1934.136 * century;
  const meanObliquity = 23 + (26 + (21.448 - century * (46.815 + century * (0.00059 - century * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(radians(omega));
  const obliquityRadians = radians(obliquity);
  const longitudeRadians = radians(meanLongitude);
  const y = Math.tan(obliquityRadians / 2) ** 2;
  const equationOfTime = 4 * degrees(
    y * Math.sin(2 * longitudeRadians)
      - 2 * eccentricity * Math.sin(anomalyRadians)
      + 4 * eccentricity * y * Math.sin(anomalyRadians) * Math.cos(2 * longitudeRadians)
      - 0.5 * y ** 2 * Math.sin(4 * longitudeRadians)
      - 1.25 * eccentricity ** 2 * Math.sin(2 * anomalyRadians)
  );
  const declination = Math.asin(Math.sin(obliquityRadians) * Math.sin(radians(trueLongitude - 0.00569 - 0.00478 * Math.sin(radians(omega)))));

  return { equationOfTime, declination };
}

function hourAngle(latitude, declination, altitude) {
  const lat = latitude * Math.PI / 180;
  const cosHourAngle = (Math.sin(altitude * Math.PI / 180) - Math.sin(lat) * Math.sin(declination))
    / (Math.cos(lat) * Math.cos(declination));

  if (!Number.isFinite(cosHourAngle) || cosHourAngle < -1 || cosHourAngle > 1) {
    throw new RangeError("The sun does not reach the required position at this location and date");
  }

  return Math.acos(cosHourAngle) * 180 / Math.PI;
}

function formatTime(date, timeZone) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(new Date(Math.round(date.getTime() / MINUTE_MS) * MINUTE_MS));
}

function calculatePrayerTimes(latitude, longitude, dateString, timeZone) {
  const [year, month, day] = dateString.split("-").map(Number);
  const localNoon = Date.UTC(year, month - 1, day, 12);
  const offset = timezoneOffsetMinutes(new Date(localNoon), timeZone);
  const utcNoon = new Date(localNoon - offset * MINUTE_MS);
  const solarDate = new Date(Date.UTC(utcNoon.getUTCFullYear(), utcNoon.getUTCMonth(), utcNoon.getUTCDate(), 12));
  const { equationOfTime, declination } = solarPosition(solarDate);
  const solarNoon = Date.UTC(
    solarDate.getUTCFullYear(), solarDate.getUTCMonth(), solarDate.getUTCDate(), 0
  ) + (720 - 4 * longitude - equationOfTime) * MINUTE_MS;
  const event = altitude => new Date(solarNoon - hourAngle(latitude, declination, altitude) * 4 * MINUTE_MS);
  const asrAltitude = Math.atan(
    1 / (HANAFI_ASR_SHADOW_FACTOR + Math.tan(Math.abs(latitude * Math.PI / 180 - declination)))
  ) * 180 / Math.PI;
  const fajr = event(-FAJR_ANGLE);
  const sunrise = event(-0.833);
  const sunset = new Date(solarNoon + hourAngle(latitude, declination, -0.833) * 4 * MINUTE_MS);
  const asr = new Date(solarNoon + hourAngle(latitude, declination, asrAltitude) * 4 * MINUTE_MS);
  const isha = new Date(solarNoon + hourAngle(latitude, declination, -ISHA_ANGLE) * 4 * MINUTE_MS);

  return {
    fajr: formatTime(fajr, timeZone),
    sunrise: formatTime(sunrise, timeZone),
    dhuhr: formatTime(new Date(solarNoon + MINUTE_MS), timeZone),
    asr: formatTime(asr, timeZone),
    sunset: formatTime(sunset, timeZone),
    maghrib: formatTime(sunset, timeZone),
    isha: formatTime(isha, timeZone)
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
    return res.status(400).json({ status: false, message: "An IANA timezone is required" });
  }

  try {
    const now = new Date();
    const localDate = date === undefined
      ? dateParts(now, timezone)
      : null;
    const dateString = date === undefined
      ? `${localDate.year}-${localDate.month}-${localDate.day}`
      : date;
    const match = typeof dateString === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
    if (!match) {
      return res.status(400).json({ status: false, message: "Date must use YYYY-MM-DD format" });
    }
    const parsedDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (parsedDate.toISOString().slice(0, 10) !== dateString) {
      return res.status(400).json({ status: false, message: "Date must be a valid calendar date" });
    }

    const timings = calculatePrayerTimes(lat, lon, dateString, timezone);
    return res.json({
      status: true,
      data: {
        date: dateString,
        timezone,
        location: { latitude: lat, longitude: lon },
        madhhab: "Hanafi",
        method: { name: "Generic", fajrAngle: FAJR_ANGLE, ishaAngle: ISHA_ANGLE, asrShadowFactor: HANAFI_ASR_SHADOW_FACTOR },
        timings
      }
    });
  } catch (error) {
    if (error instanceof RangeError && error.message.includes("required position")) {
      return res.status(422).json({ status: false, message: error.message });
    }
    if (error instanceof RangeError || error instanceof TypeError) {
      return res.status(400).json({ status: false, message: "A valid IANA timezone is required" });
    }
    throw error;
  }
});

module.exports = router;
