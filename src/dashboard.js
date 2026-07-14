// Live dashboard — a conceptual AlphaTrack rendered in the browser that mirrors the
// driver's real-time state (fader position, LEDs, LCD, encoders) PLUS a debug panel of
// the raw MCU values (per-strip fader values, V-Pot rings, selected strip) so we can SEE
// what Logic is doing. Served by the driver itself over plain HTTP + Server-Sent Events —
// no extra deps, no USB conflict (it's the driver's own state). Open the printed URL.

const http = require('http');

function createDashboard(port, log) {
  const state = {
    faderTarget: null,   // motor target 0..255
    faderInput: null,    // user's physical fader 0..255
    touching: false,
    lights: {},          // LED name -> bool
    lcd: ['', ''],       // two 16-char lines
    selectedStrip: 0,
    stripFaders: new Array(9).fill(null), // per-channel 14-bit
    vpotRings: new Array(8).fill(null),   // CC 0x30..0x37
    lastEncoder: null,   // { index, delta, cc }
    lastButton: null,    // { name, pressed }
    packet: null,        // raw 12-byte input frame
    health: { device: false, logic: false, inRate: 0, fbRate: 0, uptime: 0 },
  };
  const clients = new Set();
  let pending = null;
  let inCount = 0, fbCount = 0, lastFbTs = 0;
  const startTs = Date.now();

  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE);
    } else if (req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(state)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(state.health));
    } else {
      res.writeHead(404); res.end();
    }
  });
  server.on('error', (e) => log?.(`[dashboard] ${e.message}`));
  server.listen(port, '127.0.0.1', () => log?.(`dashboard at http://localhost:${port}`));

  // Recompute cadence once a second: input frames/s from the device, feedback msgs/s from the
  // DAW, whether the DAW is live (it streams meters continuously), and uptime.
  const healthTimer = setInterval(() => {
    state.health.inRate = inCount; inCount = 0;
    state.health.fbRate = fbCount; fbCount = 0;
    state.health.logic = (Date.now() - lastFbTs) < 3000;
    state.health.uptime = Math.floor((Date.now() - startTs) / 1000);
    broadcast();
  }, 1000);

  function broadcast() {
    const msg = `data: ${JSON.stringify(state)}\n\n`;
    for (const c of clients) { try { c.write(msg); } catch { /* dropped */ } }
  }

  return {
    update(partial) {
      if (partial.packet) inCount++; // an input frame from the device
      for (const k of Object.keys(partial)) {
        if (k === 'lights') Object.assign(state.lights, partial.lights);
        else state[k] = partial[k];
      }
      if (!pending) pending = setTimeout(() => { pending = null; broadcast(); }, 33); // ~30fps
    },
    tick() { fbCount++; lastFbTs = Date.now(); }, // a DAW → device feedback message arrived
    setStatus(s) { Object.assign(state.health, s); }, // e.g. { device: true|false }
    close() {
      clearInterval(healthTimer);
      try { server.close(); } catch { /* */ } for (const c of clients) { try { c.end(); } catch { /* */ } }
    },
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>AlphaTrack — Live</title>
<style>
  :root{--bg:#1a1c22;--panel:#2b2f3a;--edge:#3a3f4d;--dim:#555b6b;--lit:#ff5a3c;--grn:#39d98a;--txt:#c9cede}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--txt);font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;padding:18px}
  h1{font-size:15px;font-weight:600;margin:0 0 12px;color:#9aa2b5}
  .wrap{display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap}
  .device{display:flex;gap:14px;background:linear-gradient(#20232b,#171920);border:1px solid var(--edge);border-radius:14px;padding:16px}
  .col{display:flex;flex-direction:column;gap:10px;align-items:center}
  /* fader */
  .fader{position:relative;width:34px;height:280px;background:#12141a;border:1px solid var(--edge);border-radius:6px;overflow:hidden}
  .fader .fill{position:absolute;left:0;right:0;bottom:0;background:linear-gradient(#2b6cff33,#2b6cff11)}
  .cap{position:absolute;left:-4px;right:-4px;height:20px;background:linear-gradient(#e8b06a,#b07d3a);border:1px solid #6d4a1c;border-radius:4px;transition:bottom .05s linear}
  .cap.touch{box-shadow:0 0 0 2px var(--grn)}
  .faderlbl{font-size:11px;color:#8890a2}
  /* channel buttons */
  .chan{display:flex;flex-direction:column;gap:8px}
  .led-btn{position:relative;width:70px;padding:8px 6px;text-align:center;background:var(--panel);border:1px solid var(--edge);border-radius:16px;font-size:11px;letter-spacing:.5px;color:#aeb4c4}
  .led-btn.on{background:#3a2018;border-color:var(--lit);color:#ffd9cf;box-shadow:0 0 10px #ff5a3c88}
  .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#3a3f4d;margin-left:5px;vertical-align:middle}
  .dot.on{background:var(--lit);box-shadow:0 0 7px var(--lit)}
  .dot.grn.on{background:var(--grn);box-shadow:0 0 7px var(--grn)}
  /* lcd */
  .lcd{background:#0a2a6b;border:2px solid #08307f;border-radius:5px;padding:8px 10px;font:16px/1.5 "SF Mono",Menlo,monospace;color:#bcd8ff;letter-spacing:2px;text-shadow:0 0 6px #6ea8ff99;min-width:230px}
  .lcd div{white-space:pre}
  /* knobs */
  .knobs{display:flex;gap:22px;justify-content:center}
  .knob{width:56px;height:56px;border-radius:50%;background:radial-gradient(circle at 40% 35%,#4a4f5e,#23262f);border:1px solid var(--edge);position:relative}
  .knob .tick{position:absolute;left:50%;top:4px;width:3px;height:16px;background:#cfd4e2;transform-origin:50% 24px;margin-left:-1.5px;transition:transform .08s}
  .knob .tlbl{position:absolute;bottom:-16px;left:0;right:0;text-align:center;font-size:10px;color:#8890a2}
  .knob.touch{box-shadow:0 0 0 2px var(--grn)}
  /* button grid */
  .grid{display:flex;flex-direction:column;gap:8px;margin-top:14px}
  .row{display:flex;gap:8px;justify-content:center}
  .k{min-width:56px;padding:6px 8px;text-align:center;background:var(--panel);border:1px solid var(--edge);border-radius:8px;font-size:10.5px;color:#aeb4c4}
  .k.on{background:#3a2018;border-color:var(--lit);color:#ffd9cf;box-shadow:0 0 9px #ff5a3c88}
  .k.press{outline:2px solid #6ea8ff}
  /* debug */
  .debug{background:var(--panel);border:1px solid var(--edge);border-radius:12px;padding:14px;min-width:360px}
  .debug h2{font-size:12px;color:#9aa2b5;margin:0 0 8px;text-transform:uppercase;letter-spacing:1px}
  table{border-collapse:collapse;width:100%;font:12px/1.3 "SF Mono",Menlo,monospace}
  th,td{padding:4px 8px;text-align:right;border-bottom:1px solid #333846}
  th{color:#7f8698;font-weight:500}
  td:first-child,th:first-child{text-align:left}
  tr.sel{background:#2b6cff22;outline:1px solid #2b6cff66}
  tr.sel td:first-child::after{content:" ◄ SEL";color:#6ea8ff}
  .bar{display:inline-block;height:8px;background:#2b6cff;border-radius:2px;vertical-align:middle}
  .meta{margin-top:10px;font:12px/1.5 "SF Mono",Menlo,monospace;color:#aeb4c4}
  .meta b{color:#fff}
  .status{font-size:11px;color:#6b7285;margin-top:6px}
  .health{display:flex;gap:16px;align-items:center;margin:0 0 14px;padding:8px 14px;background:var(--panel);border:1px solid var(--edge);border-radius:10px;font:12px/1.4 "SF Mono",Menlo,monospace;color:#8890a2;flex-wrap:wrap}
  .hstat{display:flex;align-items:center;gap:6px}
  .hstat .dot2{width:9px;height:9px;border-radius:50%;background:#555b6b}
  .hstat.on{color:#cdd3e2}
  .hstat.on .dot2{background:var(--grn);box-shadow:0 0 7px var(--grn)}
  .hstat.off .dot2{background:var(--lit);box-shadow:0 0 7px var(--lit)}
  .hitem b{color:#cdd3e2}
  .pulse{width:10px;height:10px;border-radius:50%;background:var(--grn);opacity:.2;transition:opacity .12s;margin-left:auto}
  .pulse.beat{opacity:1}
  .bytes{display:flex;gap:3px;margin-top:6px}
  .byte{text-align:center;font:11px/1.3 "SF Mono",Menlo,monospace}
  .byte .i{color:#5a6072;font-size:9px}
  .byte .v{background:#12141a;border:1px solid #333846;border-radius:3px;padding:3px 0;width:24px;color:#8890a2}
  .byte.nz .v{color:#cdd3e2}
  .byte.chg .v{background:#3a2018;border-color:var(--lit);color:#ffd9cf}
</style></head><body>
<h1>AlphaTrack — live conceptual mirror <span id="conn" class="status">connecting…</span></h1>
<div class="health">
  <span class="hstat" id="h-device"><span class="dot2"></span>device</span>
  <span class="hstat" id="h-logic"><span class="dot2"></span>Logic (DAW)</span>
  <span class="hitem">input <b id="h-in">0</b>/s</span>
  <span class="hitem">feedback <b id="h-fb">0</b>/s</span>
  <span class="hitem">up <b id="h-up">0s</b></span>
  <span class="pulse" id="h-pulse" title="message heartbeat"></span>
</div>
<div class="wrap">
  <div class="device">
    <div class="col">
      <div><span class="dot" id="d-ANYSOLO"></span><span class="faderlbl">ANY SOLO</span></div>
      <div><span class="dot grn" id="d-WRITE"></span>W <span class="dot grn" id="d-READ"></span>R</div>
      <div class="fader"><div class="fill" id="faderfill"></div><div class="cap" id="cap"></div></div>
      <div class="faderlbl"><span id="fadval">–</span></div>
      <div class="chan">
        <div class="led-btn" id="b-TRACKREC">REC</div>
        <div class="led-btn" id="b-TRACKSOLO">SOLO</div>
        <div class="led-btn" id="b-TRACKMUTE">MUTE</div>
        <div class="led-btn" id="b-SHIFT">SHIFT</div>
      </div>
    </div>
    <div class="col" style="align-items:stretch">
      <div class="lcd"><div id="lcd0">&nbsp;</div><div id="lcd1">&nbsp;</div></div>
      <div class="knobs">
        <div class="knob" id="k0"><div class="tick"></div><div class="tlbl">ENC1</div></div>
        <div class="knob" id="k1"><div class="tick"></div><div class="tlbl">ENC2</div></div>
        <div class="knob" id="k2"><div class="tick"></div><div class="tlbl">ENC3</div></div>
      </div>
      <div class="grid">
        <div class="row" id="modes"></div>
        <div class="row" id="fkeys"></div>
        <div class="row" id="nav"></div>
        <div class="row" id="transport"></div>
      </div>
    </div>
  </div>
  <div class="debug">
    <h2>MCU debug — the strip index truth</h2>
    <table><thead><tr><th>strip</th><th>fader (14-bit)</th><th>V-Pot ring</th></tr></thead><tbody id="strips"></tbody></table>
    <div class="meta">selected strip: <b id="selstrip">0</b></div>
    <div class="meta">last encoder: <b id="lastenc">–</b></div>
    <div class="meta">last button: <b id="lastbtn">–</b></div>
    <div class="status">Turn an encoder / move faders in Logic and watch which strip lights up.</div>
    <div class="status" style="margin-top:10px">raw input frame — changed bytes lit (press any button to decode it):</div>
    <div class="bytes" id="bytes"></div>
  </div>
</div>
<script>
(function(){
  var MODES=['PAN','SEND','EQ','PLUGIN','AUTO'],FK=['F1','F2','F3','F4'],
      NAV=['TRACKPREV','TRACK','TRACKNEXT','LOOP','FLIP'],
      TR=['REWIND','FASTFORWARD','STOP','PLAY','RECORD'];
  function mk(row,names){names.forEach(function(n){var d=document.createElement('div');d.className='k';d.id='k-'+n;d.textContent=n.replace('TRACKPREV','\\u25c4').replace('TRACKNEXT','\\u25ba').replace('FASTFORWARD','\\u25b6\\u25b6').replace('REWIND','\\u25c0\\u25c0').replace('STOP','\\u25a0').replace('PLAY','\\u25b6').replace('RECORD','\\u25cf');row.appendChild(d);});}
  mk(document.getElementById('modes'),MODES);
  mk(document.getElementById('fkeys'),FK);
  mk(document.getElementById('nav'),NAV);
  mk(document.getElementById('transport'),TR);
  var tb=document.getElementById('strips');
  for(var i=0;i<8;i++){var tr=document.createElement('tr');tr.id='s'+i;tr.innerHTML='<td>'+i+'</td><td id="sf'+i+'">–</td><td id="sr'+i+'">–</td>';tb.appendChild(tr);}
  var bytesEl=document.getElementById('bytes');
  for(var b=0;b<12;b++){var bd=document.createElement('div');bd.className='byte';bd.id='byte'+b;bd.innerHTML='<div class="i">'+b+'</div><div class="v" id="by'+b+'">00</div>';bytesEl.appendChild(bd);}
  var lastPkt=[];
  function led(id,on){var e=document.getElementById(id);if(e)e.classList.toggle('on',!!on);}
  function render(s){
    // fader
    if(s.faderTarget!=null){var pct=Math.max(0,Math.min(100,s.faderTarget/255*100));
      document.getElementById('cap').style.bottom='calc('+pct+'% - 10px)';
      document.getElementById('faderfill').style.height=pct+'%';
      document.getElementById('fadval').textContent=s.faderTarget;}
    document.getElementById('cap').classList.toggle('touch',!!s.touching);
    // lights
    var L=s.lights||{};
    ['TRACKREC','TRACKSOLO','TRACKMUTE','SHIFT'].forEach(function(n){led('b-'+n,L[n]);});
    led('d-ANYSOLO',L.ANYSOLO);led('d-WRITE',L.WRITE);led('d-READ',L.READ);
    MODES.concat(FK,NAV,TR).forEach(function(n){led('k-'+n,L[n]);});
    // lcd
    if(s.lcd){document.getElementById('lcd0').textContent=(s.lcd[0]||'').padEnd(16).slice(0,16)||' ';
      document.getElementById('lcd1').textContent=(s.lcd[1]||'').padEnd(16).slice(0,16)||' ';}
    // encoders — nudge the tick toward the last delta's direction
    if(s.lastEncoder){var k=document.getElementById('k'+s.lastEncoder.index);if(k){var t=k.querySelector('.tick');
      var a=(parseFloat(k.dataset.a||'0'))+ (s.lastEncoder.delta*14);k.dataset.a=a;t.style.transform='rotate('+a+'deg)';}}
    // debug strips
    for(var i=0;i<8;i++){var fv=s.stripFaders&&s.stripFaders[i]!=null?s.stripFaders[i]:null;
      var rv=s.vpotRings&&s.vpotRings[i]!=null?s.vpotRings[i]:null;
      document.getElementById('sf'+i).innerHTML=fv==null?'–':(fv+' <span class="bar" style="width:'+(fv/16383*60)+'px"></span>');
      document.getElementById('sr'+i).textContent=rv==null?'–':rv;
      document.getElementById('s'+i).classList.toggle('sel',i===s.selectedStrip);}
    document.getElementById('selstrip').textContent=s.selectedStrip;
    if(s.lastEncoder)document.getElementById('lastenc').textContent='enc'+s.lastEncoder.index+' \\u0394'+s.lastEncoder.delta+' \\u2192 CC '+s.lastEncoder.cc+' (V-Pot '+(s.lastEncoder.cc-15)+')';
    if(s.lastButton)document.getElementById('lastbtn').textContent=s.lastButton.name+' '+(s.lastButton.pressed?'\\u25cf down':'up');
    if(s.packet){for(var b=0;b<12;b++){var v=s.packet[b]||0;document.getElementById('by'+b).textContent=('0'+v.toString(16)).slice(-2);var el=document.getElementById('byte'+b);el.classList.toggle('nz',v!==0);el.classList.toggle('chg',lastPkt.length===12&&lastPkt[b]!==v);}lastPkt=s.packet.slice();}
    if(s.health){var h=s.health;
      document.getElementById('h-device').className='hstat '+(h.device?'on':'off');
      document.getElementById('h-logic').className='hstat '+(h.logic?'on':'off');
      document.getElementById('h-in').textContent=h.inRate;
      document.getElementById('h-fb').textContent=h.fbRate;
      var m=Math.floor(h.uptime/60),sec=h.uptime%60;document.getElementById('h-up').textContent=(m?m+'m ':'')+sec+'s';
      var pl=document.getElementById('h-pulse');pl.classList.add('beat');setTimeout(function(){pl.classList.remove('beat');},120);
    }
  }
  var es=new EventSource('/events');
  es.onmessage=function(e){document.getElementById('conn').textContent='\\u25cf live';document.getElementById('conn').style.color='#39d98a';render(JSON.parse(e.data));};
  es.onerror=function(){document.getElementById('conn').textContent='\\u25cb disconnected';document.getElementById('conn').style.color='#ff5a3c';};
})();
</script>
</body></html>`;

module.exports = { createDashboard };
