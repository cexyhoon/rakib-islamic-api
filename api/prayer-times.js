const express = require("express");
const router = express.Router();

const getDateParts = (date, timeZone) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
};

const getTimeZoneOffset = (year, month, day, timeZone) => {
  const localNoon = Date.UTC(year, month - 1, day, 12);
  let utcNoon = localNoon;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(utcNoon)).map(({ type, value }) => [type, value])
    );
    const displayedAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    utcNoon += localNoon - displayedAsUtc;
  }

  return (localNoon - utcNoon) / 60000;
};

const getSolarPosition = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayOfYear = Math.floor((date - Date.UTC(year, 0, 0)) / 86400000);
  const daysInYear = new Date(Date.UTC(year, 1, 29)).getUTCDate() === 29 ? 366 : 365;
  const gamma = (2 * Math.PI / daysInYear) * (dayOfYear - 1);
  const equationOfTime = 229.18 * (
    0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma)
  );
  const declination = 0.006918 - 0.399912 * Math.cos(gamma)
    + 0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma)
    + 0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma)
    + 0.00148 * Math.sin(3 * gamma);

  return { equationOfTime, declination };
};

const getHourAngle = (latitude, declination, altitude) => {
  const lat = latitude * Math.PI / 180;
  const alt = altitude * Math.PI / 180;
  const cosHourAngle = (
    Math.sin(alt) - Math.sin(lat) * Math.sin(declination)
  ) / (Math.cos(lat) * Math.cos(declination));

  if (cosHourAngle < -1 || cosHourAngle > 1) {
    throw new RangeError("Prayer time is unavailable for this location and date");
  }

  return Math.acos(cosHourAngle) * 180 / Math.PI;
};

const formatTime = (minutes) => {
  const roundedMinutes = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(roundedMinutes / 60);
  const mins = roundedMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
};

router.get("/", (req, res) => {
  const latitude = Number(req.query.latitude);
  const longitude = Number(req.query.longitude);
  const { timezone, date } = req.query;

  if (
    req.query.latitude === undefined || req.query.latitude === "" || !Number.isFinite(latitude)
    || latitude < -90 || latitude > 90
  ) {
    return res.status(400).json({ status: false, message: "A valid latitude is required" });
  }

  if (
    req.query.longitude === undefined || req.query.longitude === "" || !Number.isFinite(longitude)
    || longitude < -180 || longitude > 180
  ) {
    return res.status(400).json({ status: false, message: "A valid longitude is required" });
  }

  if (typeof timezone !== "string" || !timezone.trim()) {
    return res.status(400).json({ status: false, message: "A valid IANA timezone is required" });
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch (error) {
    if (error instanceof RangeError) {
      return res.status(400).json({ status: false, message: "A valid IANA timezone is required" });
    }
    throw error;
  }

  let dateString = date;
  if (dateString === undefined) {
    const currentDate = getDateParts(new Date(), timezone);
    dateString = `${currentDate.year}-${currentDate.month}-${currentDate.day}`;
  }

  if (typeof dateString !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return res.status(400).json({ status: false, message: "Date must use YYYY-MM-DD format" });
  }

  const [, yearString, monthString, dayString] = dateString.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const year = Number(yearString);
  const month = Number(monthString);
  const day = Number(dayString);
  const parsedDate = new Date(Date.UTC(year, month - 1, day));
  if (
    parsedDate.getUTCFullYear() !== year
    || parsedDate.getUTCMonth() !== month - 1
    || parsedDate.getUTCDate() !== day
  ) {
    return res.status(400).json({ status: false, message: "Date must be a valid calendar date" });
  }

  try {
    const { equationOfTime, declination } = getSolarPosition(year, month, day);
    const offset = getTimeZoneOffset(year, month, day, timezone);
    const solarNoon = 720 - 4 * longitude - equationOfTime + offset;
    const sunriseAngle = getHourAngle(latitude, declination, -0.833);
    const fajrAngle = getHourAngle(latitude, declination, -18);
    const ishaAngle = getHourAngle(latitude, declination, -17);
    const asrAltitude = Math.atan(
      1 / (2 + Math.tan(Math.abs(latitude * Math.PI / 180 - declination)))
    ) * 180 / Math.PI;
    const asrAngle = getHourAngle(latitude, declination, asrAltitude);

    return res.json({
      status: true,
      data: {
        date: dateString,
        timezone,
        latitude,
        longitude,
        method: "Fajr 18°, Isha 17°, Hanafi Asr (shadow factor 2)",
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
  } catch (error) {
    if (error instanceof RangeError) {
      return res.status(422).json({ status: false, message: error.message });
    }
    throw error;
  }
});

module.exports = router;
