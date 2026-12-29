'use strict';
// Session duration is a local Windows-owner choice, never a remote request.
const SESSION_MINUTES=Object.freeze([30,60,120,240,480,600,720]);
const MAX_SESSION_MS=SESSION_MINUTES.at(-1)*60*1000;
const UNLIMITED_RECONNECT_MS=5*60*1000;
function sessionDuration(minutes){
  return minutes==='unlimited'?Infinity:SESSION_MINUTES.includes(minutes)?minutes*60*1000:0;
}
function remainingSession(endsAt,now=Date.now()){
  return endsAt===Infinity?Infinity:Number.isFinite(endsAt)?Math.max(0,endsAt-now):0;
}
function sessionStatus(endsAt,now=Date.now()){
  // Infinity cannot be sent over JSON; use an explicit wire flag.
  return endsAt===Infinity?{unlimited:true}:{remainingMs:remainingSession(endsAt,now)};
}
// Unlimited active control still has a short, authenticated reconnect window.
// Fixed-duration sessions may resume only until the original expiry.
function pauseDeadline(endsAt,now=Date.now()){
  return endsAt===Infinity?now+UNLIMITED_RECONNECT_MS:remainingSession(endsAt,now)>0?endsAt:0;
}
module.exports={SESSION_MINUTES,MAX_SESSION_MS,UNLIMITED_RECONNECT_MS,sessionDuration,remainingSession,sessionStatus,pauseDeadline};
