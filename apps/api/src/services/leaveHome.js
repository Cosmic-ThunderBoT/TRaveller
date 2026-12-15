// Equation 1.1: T_leave = T_bus,stop - (T_home,stop + B)
const config = require('../config');
const { haversineKm, addMinutes } = require('../util');

// Home to stop travel time when no routing API answer is available: straight-line distance,
// stretched for roads, divided by a mixed walking and rickshaw speed. A routing API replaces this later.
function estimateHomeToStopMinutes(home, stop) {
  const km = haversineKm(home.lat, home.lng, stop.lat, stop.lng) * 1.3;
  return Math.max(1, Math.round((km / config.policy.homeTravelSpeedKmh) * 60));
}

function recommend({ busEta, travelMinutes, bufferMinutes, now = new Date() }) {
  const leaveAt = addMinutes(busEta, -(travelMinutes + bufferMinutes));
  const minutesUntilLeave = Math.round((leaveAt - now) / 60000);
  return {
    bus_eta: busEta,
    travel_minutes: travelMinutes,
    buffer_minutes: bufferMinutes,
    leave_at: leaveAt,
    minutes_until_leave: minutesUntilLeave,
    state: minutesUntilLeave > 0 ? 'wait' : (busEta - now) > 0 ? 'leave_now' : 'missed',
  };
}
module.exports = { recommend, estimateHomeToStopMinutes };
