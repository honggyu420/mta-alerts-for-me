const express = require('express');
const path = require('node:path');
const protobuf = require('protobufjs');
const config = require('./config/config');
const FeedMessage = protobuf.loadSync(path.join(__dirname, 'gtfs-realtime.proto'))
  .lookupType('transit_realtime.FeedMessage');

const my_number = config.my_number
const twilio_number = config.twilio_number
const twilio_sid = config.twilio_sid
const twilio_auth_token = config.twilio_auth_token

const client = require('twilio')(twilio_sid, twilio_auth_token);
var app = express();

//for debugging
app.listen(8000, function() {
    console.log("server online on port 8000");
});
app.use(express.static(path.join(__dirname, 'public')));

var epochToHHMM = function(epoch) {
    let now = new Date(epoch*1000);
    let is_pm = false
    let hrs = now.getHours();
    if (hrs > 12) {
        hrs -= 12
        is_pm = true
    }
    const mins = now.getMinutes();
    let hhmm = hrs + ":" + (mins < 10 ? "0" + mins : mins) + (is_pm? ' PM' : ' AM');

    return hhmm
}

var formatMessage = function(data) {
    let message = "\nDEPARTURES:\n"
    let kingston_count = 0;
    let nostrand_count = 0;
    for (let departure of data) {
        let time = epochToHHMM(departure.arrival_time)
        if (departure.stop === 'kingston' && kingston_count != 3 && departure.minutes_left > 5) {
            message += `• Kingston (C) in ${departure.minutes_left} minutes at ${time}\n`
            kingston_count += 1
        } else if (departure.stop === 'nostrand' && nostrand_count != 3 && departure.minutes_left > 5) {
            message += `• Nostrand (A) in ${departure.minutes_left} minutes at ${time}\n`
            nostrand_count += 1
        }
    }

    return message
}

var getKingstonNostrandStopTimes = function(feed) {
  let data = [];
  let now = Math.floor(new Date().getTime()/1000.0);
  let kingston_stops = ["A47N"]
  let nostrand_stops = ["A46N"]
  feed.entity.forEach(entity => {
    if (entity.tripUpdate) {
        entity.tripUpdate.stopTimeUpdate.forEach(time => {
            if (!time.arrival || !time.arrival.time) return;
            let arrival_time = Number(time.arrival.time)
            let seconds_left = arrival_time - now
            let minutes_left = Math.floor(seconds_left/60)
            if (minutes_left > 0) {
                let route = entity.tripUpdate.trip.routeId
                let datum = {route, arrival_time, minutes_left}
                if (kingston_stops.indexOf(time.stopId) > -1) {
                    datum.stop = "kingston"
                    data.push(datum)
                } else if (nostrand_stops.indexOf(time.stopId) > -1) {
                    datum.stop = "nostrand"
                    data.push(datum)
                }
            }
        })
    }
  })
  data.sort((a,b) => {
      if(a.minutes_left > b.minutes_left) {
          return 1
      } else {
          return -1
      }
  })

  return data
}

async function getNextDepartures(req, res, next) {
  if (!process.env.ALERTS_TOKEN || req.get('Authorization') !== `Bearer ${process.env.ALERTS_TOKEN}`) {
    return res.sendStatus(401);
  }
  try {
    const response = await fetch(
      'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace',
      { signal: AbortSignal.timeout(10000) }
    );
    if (!response.ok) return res.sendStatus(502);
    const feed = FeedMessage.decode(new Uint8Array(await response.arrayBuffer()));
    const data = getKingstonNostrandStopTimes(feed);
    await client.messages.create({ to: my_number, from: twilio_number, body: formatMessage(data) });
    res.send(data);
  } catch (error) {
    next(error);
  }
}

app.get('/me', getNextDepartures);
