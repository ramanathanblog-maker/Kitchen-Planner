const { todayStr } = require('./dates');
const { syncStatus } = require('./haSync');

function getSpecialDaysData(db) {
  const types = db.prepare('SELECT * FROM special_day_types ORDER BY name').all();
  const dates = db
    .prepare(
      `SELECT sdd.date, sdd.special_day_type_id, sdd.source, sdt.name AS type_name
       FROM special_day_dates sdd JOIN special_day_types sdt ON sdt.id = sdd.special_day_type_id
       WHERE sdd.date >= ? ORDER BY sdd.date`
    )
    .all(todayStr());
  return { types, dates, ha: syncStatus(db) };
}

module.exports = { getSpecialDaysData };
