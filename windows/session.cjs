'use strict';
// Session duration is a local Windows-owner choice, never a remote request.
const SESSION_MINUTES=Object.freeze([30,60,120,240,480,600,720]);
const MAX_SESSION_MS=SESSION_MINUTES.at(-1)*60*1000;
function sessionDuration(minutes){
  return SESSION_MINUTES.includes(minutes)?minutes*60*1000:0;
}
function remainingSession(endsAt,now=Date.now()){
  return Number.isFinite(endsAt)?Math.max(0,endsAt-now):0;
}
function pauseDeadline(endsAt,now,graceMs){
  return Math.min(endsAt,now+graceMs);
}
module.exports={SESSION_MINUTES,MAX_SESSION_MS,sessionDuration,remainingSession,pauseDeadline};
