const express = require("express");
const router = express.Router();

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function getTimezoneOffset(date, timezone) {
  const instant = new Date(`${date}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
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

function solarPosition(date) {
  const dayOfYear = Math.floor(
    (Date.parse(`${date}T00:00:00Z`) - Date.UTC(Number(date.slice(0, 4)), 0, 0)) /
      86400000
  );
  const daysInYear = new Date(`${date.slice(0, 4)}-12-31T00:00:00Z`).getUTCDate() === 31 &&
    new Date(`${date.slice(0, 4)}-12-31T00:00:00Z`).getUTCMonth() === 11
    ? (Number(date.slice(0, 4)) % 4 === 0 &&
      (Number(date.slice(0, 4)) % 100 !== 0 || Number(date.slice(0, 4)) % 400 === 0)
        ? 366
        : 365)
    : 365;
  const gamma = (2 * Math.PI / daysInYear) * (dayOfYear - 1);
  const equationOfTime = 229.18 * (
    0.000075 +
    0.001868 * Math.cos(gamma) -
    0.032077 * Math.sin(gamma) -
    0.014615 * Math.cos(2 * gamma) -
    0.040849 * Math.sin(2 * gamma)
  );
  const declination =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  return { equationOfTime, declination };
}

function hourAngle(latitude, declination, altitude) {
  const lat = latitude * DEG_TO_RAD;
  const cosHourAngle =
    (Math.sin(altitude * DEG_TO_RAD) - Math.sin(lat) * Math.sin(declination)) /
    (Math.cos(lat) * Math.cos(declination));

  if (cosHourAngle < -1 || cosHourAngle > 1) {
    return null;
  }

  return Math.acos(cosHourAngle) * RAD_TO_DEG;
}

function formatTime(minutes) {
  const roundedMinutes = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = String(Math.floor(roundedMinutes / 60)).padStart(2, "0");
  const remainder = String(roundedMinutes % 60).padStart(2, "0");

  return `${hours}:${remainder}`;
}

function getLocalDate(timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

  return `${values.year}-${values.month}-${values.day}`;
}

router.get("/", (req, res) => {
  const { latitude, longitude, timezone } = req.query;
  const dateParam = req.query.date;
  const latitudeValue = typeof latitude === "string" ? Number(latitude) : NaN;
  const longitudeValue = typeof longitude === "string" ? Number(longitude) : NaN;

  if (
    !Number.isFinite(latitudeValue) || latitudeValue < -90 || latitudeValue > 90 ||
    !Number.isFinite(longitudeValue) || longitudeValue < -180 || longitudeValue > 180
  ) {
    return res.status(400).json({
      status: false,
      message: "Valid latitude and longitude are required"
    });
  }

  if (typeof timezone !== "string" || !timezone) {
    return res.status(400).json({
      status: false,
      message: "A valid IANA timezone is required"
    });
  }

  let date;
  let timezoneOffset;
  try {
    date = dateParam === undefined ? getLocalDate(timezone) : dateParam;
    if (
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
    ) {
      return res.status(400).json({
        status: false,
        message: "date must be a valid YYYY-MM-DD date"
      });
    }
    timezoneOffset = getTimezoneOffset(date, timezone);
  } catch (error) {
    if (error instanceof RangeError) {
      return res.status(400).json({
        status: false,
        message: "A valid IANA timezone is required"
      });
    }
    throw error;
  }

  const { equationOfTime, declination } = solarPosition(date);
  const solarNoon = 720 - 4 * longitudeValue + timezoneOffset - equationOfTime;
  const sunriseAngle = hourAngle(latitudeValue, declination, -0.833);
  const fajrAngle = hourAngle(latitudeValue, declination, -18);
  const ishaAngle = hourAngle(latitudeValue, declination, -17);
  const asrAltitude = Math.atan(
    1 / (2 + Math.tan(Math.abs(latitudeValue * DEG_TO_RAD - declination)))
  ) * RAD_TO_DEG;
  const asrAngle = hourAngle(latitudeValue, declination, asrAltitude);

  if ([sunriseAngle, fajrAngle, ishaAngle, asrAngle].some((angle) => angle === null)) {
    return res.status(422).json({
      status: false,
      message: "Prayer times cannot be calculated for this location and date"
    });
  }

  res.json({
    status: true,
    data: {
      date,
      timezone,
      latitude: latitudeValue,
      longitude: longitudeValue,
      calculation: {
        fajrAngle: 18,
        ishaAngle: 17,
        asrSchool: "Hanafi"
      },
      times: {
        fajr: formatTime(solarNoon - 4 * fajrAngle),
        sunrise: formatTime(solarNoon - 4 * sunriseAngle),
        dhuhr: formatTime(solarNoon),
        asr: formatTime(solarNoon + 4 * asrAngle),
        maghrib: formatTime(solarNoon + 4 * sunriseAngle),
        isha: formatTime(solarNoon + 4 * ishaAngle)
      }
    }
  });
});

module.exports = router;
