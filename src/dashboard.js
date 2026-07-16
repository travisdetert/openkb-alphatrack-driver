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
  let inCount = 0, fbCount = 0, lastFbTs = 0, encSeq = 0;
  let commandHandler = null; // panel → driver commands (e.g. Vegas), registered via onCommand()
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
      // No CORS header: this is a loopback-only endpoint consumed by the tray (Node http, not a
      // browser) and the same-origin dashboard page. Omitting `Access-Control-Allow-Origin` keeps
      // any website you visit from cross-origin reading your device/DAW status.
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.health));
    } else if (req.url === '/command' && req.method === 'POST') {
      // Loopback-only control channel for same-origin panel buttons. Body: {"name":"vegas"}.
      // The registered handler whitelists which command names actually do anything.
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let name = '';
        try { name = String((JSON.parse(body || '{}') || {}).name || ''); } catch { /* */ }
        let ok = false;
        try { if (commandHandler && name) { commandHandler(name); ok = true; } } catch { /* */ }
        res.writeHead(ok ? 202 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok }));
      });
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
      // Stamp each real encoder event with a monotonic id. lastEncoder is a sticky field that
      // rides along on every re-broadcast (~26/s); without an id the panel would re-rotate the
      // knob on every frame and spin forever. The client rotates once per new id instead.
      if (partial.lastEncoder) partial.lastEncoder.n = ++encSeq;
      for (const k of Object.keys(partial)) {
        if (k === 'lights') Object.assign(state.lights, partial.lights);
        else state[k] = partial[k];
      }
      if (!pending) pending = setTimeout(() => { pending = null; broadcast(); }, 33); // ~30fps
    },
    tick() { fbCount++; lastFbTs = Date.now(); }, // a DAW → device feedback message arrived
    setStatus(s) { Object.assign(state.health, s); }, // e.g. { device: true|false }
    onCommand(fn) { commandHandler = fn; }, // register the panel → driver command handler
    close() {
      clearInterval(healthTimer);
      try { server.close(); } catch { /* */ } for (const c of clients) { try { c.end(); } catch { /* */ } }
    },
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>AlphaTrack — Live</title>
<style>
  :root{
    --bg0:#0a0c10;--bg1:#141822;
    --txt:#c7ccd8;--dim:#767c8d;--faint:#4c5261;
    --amber:#ff5a2c;--amber-glow:rgba(255,90,44,.55);
    --grn:#37d98a;--grn-glow:rgba(55,217,138,.5);
    --blue:#5b9dff;--blue-glow:rgba(91,157,255,.6);
    --lcd-ink:#8fd2ff;--lcd-glow:rgba(120,190,255,.6);
    --mono:"SF Mono",ui-monospace,Menlo,Consolas,monospace;
    --edge:#0c0e13;
  }
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;color:var(--txt);padding:16px;
    font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
    background:radial-gradient(1300px 720px at 50% -12%,#171b26,#080a0e 72%);}

  /* ---- top bar / HUD ---- */
  .topbar{display:flex;align-items:center;gap:18px;margin-bottom:14px;flex-wrap:wrap}
  .brand{display:flex;align-items:center;gap:12px;margin-right:auto}
  .mark{width:36px;height:36px;border-radius:10px;display:grid;place-items:center;color:#fff;
    font-weight:800;font-size:17px;letter-spacing:-1px;
    background:linear-gradient(135deg,#ff6a3d,#c9321c);
    box-shadow:0 6px 16px rgba(255,90,44,.35),inset 0 1px 0 rgba(255,255,255,.45)}
  .bt1{font-size:16px;font-weight:700;color:#e9ecf3;letter-spacing:.2px}
  .bt2{font-size:11px;color:var(--dim)}
  .hud{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .chip{display:inline-flex;align-items:center;gap:8px;padding:6px 13px;border-radius:20px;
    font:600 11px var(--mono);letter-spacing:.4px;color:var(--dim);
    background:#12151d;border:1px solid #20242e}
  .chip::before{content:"";width:8px;height:8px;border-radius:50%;background:#3a404c;transition:.2s}
  .chip.ok{color:#d6ffe9;border-color:rgba(55,217,138,.4);background:rgba(55,217,138,.09)}
  .chip.ok::before{background:var(--grn);box-shadow:0 0 9px var(--grn)}
  .chip.bad{color:#ffd8ce;border-color:rgba(255,90,44,.35);background:rgba(255,90,44,.08)}
  .chip.bad::before{background:var(--amber);box-shadow:0 0 9px var(--amber)}
  .meter{display:flex;flex-direction:column;align-items:center;min-width:42px;line-height:1}
  .mval{font:700 15px var(--mono);color:#e5e9f2}
  .mlbl{margin-top:3px;font:600 9px var(--mono);color:var(--faint);letter-spacing:1px;text-transform:uppercase}
  .pulse{width:11px;height:11px;border-radius:50%;background:var(--grn);opacity:.16;transition:opacity .14s,box-shadow .14s}
  .pulse.beat{opacity:1;box-shadow:0 0 13px var(--grn-glow)}
  .conn{font:600 11px var(--mono);color:var(--dim);white-space:nowrap}
  .cmd-btn{font:600 11px var(--mono);letter-spacing:.4px;color:var(--dim);cursor:pointer;
    background:#141821;border:1px solid #222a36;border-radius:20px;padding:6px 13px;transition:.15s}
  .cmd-btn:hover{color:var(--amber);border-color:var(--amber);box-shadow:0 0 10px var(--amber-glow)}
  .cmd-btn:active{transform:translateY(1px)}
  .cmd-btn:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
  .cmd-btn.busy{color:var(--amber);border-color:var(--amber);pointer-events:none;
    animation:vegaspulse .55s ease-in-out infinite alternate}
  @keyframes vegaspulse{from{box-shadow:0 0 3px var(--amber-glow)}to{box-shadow:0 0 15px var(--amber)}}

  /* ---- layout ---- */
  .deck{display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap}
  .hw{display:flex;gap:20px;padding:18px;border-radius:18px;
    background:linear-gradient(155deg,#282c36,#14161c 72%);
    box-shadow:0 24px 50px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.07),inset 0 0 0 1px var(--edge)}
  .wing,.face{display:flex;flex-direction:column;gap:11px}
  .glbl{font:700 9px var(--mono);color:var(--faint);letter-spacing:1.4px;text-transform:uppercase;margin-bottom:7px}

  /* ---- indicators ---- */
  .ind{display:flex;align-items:center;justify-content:center;gap:5px}
  .dot{width:9px;height:9px;border-radius:50%;background:#2a2f3a;box-shadow:inset 0 0 2px #000;display:inline-block}
  .dot.on{background:var(--amber);box-shadow:0 0 9px var(--amber)}
  .dot.grn.on{background:var(--grn);box-shadow:0 0 9px var(--grn)}
  .ilbl{font:600 9px var(--mono);color:var(--faint);letter-spacing:1px;margin-right:6px}

  /* ---- fader ---- */
  .fader{position:relative;width:48px;height:236px;margin:2px auto 0;border-radius:9px;
    background:linear-gradient(#0b0d12,#050609);
    box-shadow:inset 0 2px 7px #000,inset 0 0 0 1px #262b35}
  .fader .slot{position:absolute;left:50%;top:14px;bottom:14px;width:4px;margin-left:-2px;
    background:#000;border-radius:2px;box-shadow:inset 0 0 3px #000,0 0 0 1px #1a1e26}
  .fader .fill{position:absolute;left:7px;right:7px;bottom:9px;border-radius:5px;height:0;opacity:.55;
    background:linear-gradient(var(--amber),rgba(255,90,44,.1));transition:height .06s linear}
  .ghost{position:absolute;left:-7px;right:-7px;height:2px;bottom:9px;display:none;
    background:var(--blue);box-shadow:0 0 8px var(--blue-glow);transition:bottom .06s linear}
  .cap{position:absolute;left:-4px;right:-4px;height:26px;bottom:0;border-radius:6px;
    background:linear-gradient(#e2e6ee,#9096a3 46%,#565b68);
    box-shadow:0 4px 8px rgba(0,0,0,.55),inset 0 1px 0 #fff,inset 0 -2px 4px #3a3f49;
    transition:bottom .06s linear}
  .cap::after{content:"";position:absolute;left:6px;right:6px;top:50%;height:2px;margin-top:-1px;
    background:#3a3f49;border-radius:1px;box-shadow:0 4px 0 #4a505c,0 -4px 0 #4a505c}
  .cap.touch{box-shadow:0 0 0 2px var(--grn),0 0 16px var(--grn-glow),0 4px 8px rgba(0,0,0,.55),inset 0 1px 0 #fff}
  .fadval{text-align:center;font:700 13px var(--mono);color:#e5e9f2}
  .fadval small{display:block;margin-top:2px;font:600 8px var(--mono);color:var(--faint);letter-spacing:1.5px}

  /* ---- channel buttons ---- */
  .chan{display:flex;flex-direction:column;gap:7px;margin-top:2px}

  /* ---- buttons (shared) ---- */
  .k,.led-btn{position:relative;text-align:center;color:var(--txt);border:1px solid var(--edge);
    background:linear-gradient(#2c313c,#1b1f28);
    box-shadow:0 2px 3px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.06);
    font:600 10.5px/1 var(--mono);letter-spacing:.5px;transition:.08s}
  .led-btn{padding:12px 6px 10px;border-radius:11px}
  .k{min-width:52px;padding:11px 7px 9px;border-radius:10px}
  .k::before,.led-btn::before{content:"";position:absolute;top:5px;left:50%;transform:translateX(-50%);
    width:5px;height:5px;border-radius:50%;background:#0b0d12;box-shadow:inset 0 0 2px #000}
  .k.on,.led-btn.on{color:#fff;border-color:var(--amber);
    background:linear-gradient(#5c2617,#39160e);
    box-shadow:0 0 14px var(--amber-glow),inset 0 0 9px rgba(255,90,44,.35)}
  .k.on::before,.led-btn.on::before{background:var(--amber);box-shadow:0 0 7px var(--amber)}
  .k.press{outline:2px solid var(--blue);outline-offset:1px}

  /* ---- LCD ---- */
  .lcd{background:linear-gradient(#093a86,#05245a);border-radius:7px;padding:11px 15px;
    font:700 17px/1.5 var(--mono);color:var(--lcd-ink);letter-spacing:3px;white-space:pre;
    text-shadow:0 0 8px var(--lcd-glow);
    box-shadow:inset 0 0 14px rgba(0,0,0,.6),inset 0 0 0 1px #0b45a0,0 0 20px rgba(30,90,200,.25)}

  /* ---- knobs ---- */
  .knobs{display:flex;gap:26px;justify-content:center;padding-bottom:2px}
  .kn{display:flex;flex-direction:column;align-items:center;gap:8px}
  .knob{width:62px;height:62px;border-radius:50%;position:relative;
    background:radial-gradient(circle at 50% 36%,#6c7282,#373c48 60%,#20242d 100%);
    box-shadow:0 5px 10px rgba(0,0,0,.55),inset 0 1px 0 #8d93a3,inset 0 -4px 7px #14161c}
  .knob::before{content:"";position:absolute;inset:9px;border-radius:50%;
    background:repeating-conic-gradient(#3b404c 0 4deg,#31353f 4deg 8deg);box-shadow:inset 0 0 5px #000}
  .knob .tick{position:absolute;left:50%;top:7px;width:3px;height:15px;margin-left:-1.5px;z-index:2;
    background:var(--amber);border-radius:2px;box-shadow:0 0 7px var(--amber-glow);
    transform-origin:50% 24px;transition:transform .1s}
  .knob.touch{box-shadow:0 0 0 2px var(--grn),0 0 14px var(--grn-glow),0 5px 10px rgba(0,0,0,.55)}
  .klbl{font:600 9px var(--mono);color:var(--faint);letter-spacing:1px}

  .btns{display:flex;flex-direction:column;gap:13px}
  .row{display:flex;gap:9px;justify-content:center}

  /* ---- telemetry column ---- */
  .signal{flex:1;min-width:290px;display:flex;flex-direction:column;gap:18px;padding:20px;border-radius:18px;
    background:linear-gradient(#171a22,#101218);box-shadow:inset 0 0 0 1px #20242d,0 24px 50px rgba(0,0,0,.4)}
  .sh{font:700 10px var(--mono);color:#8b92a4;letter-spacing:1.4px;text-transform:uppercase;margin-bottom:11px}
  .sh small{color:var(--faint);font-weight:600;text-transform:none;letter-spacing:.4px}

  .mixer{display:flex;gap:7px;align-items:flex-end;justify-content:space-between}
  .strip{display:flex;flex-direction:column;align-items:center;gap:6px;flex:1}
  .strip .track{position:relative;width:11px;height:96px;border-radius:6px;overflow:hidden;
    background:#0a0c11;box-shadow:inset 0 0 0 1px #20252f,inset 0 2px 4px #000}
  .strip .track i{position:absolute;left:0;right:0;bottom:0;height:0;
    background:linear-gradient(var(--blue),rgba(91,157,255,.15));transition:height .09s}
  .strip .ring{font:600 9px var(--mono);color:var(--dim)}
  .strip .idx{font:700 9px var(--mono);color:var(--faint)}
  .strip.sel .idx{color:var(--amber)}
  .strip.sel .track{box-shadow:inset 0 0 0 1px var(--amber),inset 0 2px 4px #000}
  .strip.sel .track i{background:linear-gradient(var(--amber),rgba(255,90,44,.15))}

  .readouts{display:flex;flex-direction:column;gap:8px}
  .ro{display:flex;align-items:center;gap:12px;padding:9px 12px;border-radius:9px;
    background:#0e1017;box-shadow:inset 0 0 0 1px #1c202a}
  .rok{font:700 9px var(--mono);color:var(--faint);letter-spacing:1px;min-width:66px}
  .rov{font:600 12px var(--mono);color:#dfe3ec}

  .bytes{display:flex;gap:4px}
  .byte{flex:1;text-align:center;font:11px/1.3 var(--mono)}
  .byte .i{color:#565c6c;font-size:9px;margin-bottom:2px}
  .byte .v{background:#0b0d12;border:1px solid #1c202a;border-radius:4px;padding:4px 0;color:#767c8d}
  .byte.nz .v{color:#dfe3ec}
  .byte.chg .v{background:#3c1a10;border-color:var(--amber);color:#ffd9cf;box-shadow:0 0 8px var(--amber-glow)}
  .note{font:600 10px var(--mono);color:var(--faint);margin-top:9px;line-height:1.5}
  .swatch{display:inline-block;width:9px;height:9px;border-radius:2px;vertical-align:middle;margin:0 3px 0 8px}
  .swatch.b{background:var(--blue)}.swatch.a{background:var(--amber)}
</style></head><body>
<div class="topbar">
  <div class="brand">
    <div class="mark">A</div>
    <div><div class="bt1">AlphaTrack</div><div class="bt2">live driver mirror · Mackie Control bridge</div></div>
  </div>
  <div class="hud">
    <span class="chip" id="h-device">device</span>
    <span class="chip" id="h-logic">Logic (DAW)</span>
    <div class="meter"><span class="mval" id="h-in">0</span><span class="mlbl">in/s</span></div>
    <div class="meter"><span class="mval" id="h-fb">0</span><span class="mlbl">fb/s</span></div>
    <div class="meter"><span class="mval" id="h-up">0s</span><span class="mlbl">up</span></div>
    <span class="pulse" id="h-pulse" title="message heartbeat"></span>
    <span class="conn" id="conn">connecting&hellip;</span>
    <button class="cmd-btn" id="vegasBtn" title="Run the LED + LCD light show on the device">&#127920; Vegas</button>
  </div>
</div>
<div class="deck">
  <div class="hw">
    <section class="wing">
      <div class="glbl" style="text-align:center">selected strip</div>
      <div class="ind"><span class="dot" id="d-ANYSOLO"></span><span class="ilbl">ANY&nbsp;SOLO</span></div>
      <div class="ind">
        <span class="dot grn" id="d-WRITE"></span><span class="ilbl">WR</span>
        <span class="dot grn" id="d-READ"></span><span class="ilbl">RD</span>
      </div>
      <div class="fader">
        <div class="slot"></div>
        <div class="fill" id="faderfill"></div>
        <div class="ghost" id="faderghost"></div>
        <div class="cap" id="cap"></div>
      </div>
      <div class="fadval"><span id="fadval">&ndash;</span><small>MOTOR</small></div>
      <div class="chan">
        <div class="led-btn" id="b-TRACKREC">REC</div>
        <div class="led-btn" id="b-TRACKSOLO">SOLO</div>
        <div class="led-btn" id="b-TRACKMUTE">MUTE</div>
        <div class="led-btn" id="b-SHIFT">SHIFT</div>
      </div>
    </section>
    <section class="face">
      <div class="lcd"><div id="lcd0">&nbsp;</div><div id="lcd1">&nbsp;</div></div>
      <div>
        <div class="glbl">V-Pots &middot; touch encoders</div>
        <div class="knobs">
          <div class="kn"><div class="knob" id="k0"><div class="tick"></div></div><div class="klbl">ENC1</div></div>
          <div class="kn"><div class="knob" id="k1"><div class="tick"></div></div><div class="klbl">ENC2</div></div>
          <div class="kn"><div class="knob" id="k2"><div class="tick"></div></div><div class="klbl">ENC3</div></div>
        </div>
      </div>
      <div class="btns">
        <div><div class="glbl">V-Pot assign</div><div class="row" id="modes"></div></div>
        <div><div class="glbl">function</div><div class="row" id="fkeys"></div></div>
        <div><div class="glbl">navigate / mode</div><div class="row" id="nav"></div></div>
        <div><div class="glbl">transport</div><div class="row" id="transport"></div></div>
      </div>
    </section>
  </div>
  <aside class="signal">
    <div>
      <div class="sh">MCU strips <small>— the index truth, selected lights amber</small></div>
      <div class="mixer" id="strips"></div>
    </div>
    <div>
      <div class="sh">last events</div>
      <div class="readouts">
        <div class="ro"><span class="rok">SELECTED</span><span class="rov" id="selstrip">0</span></div>
        <div class="ro"><span class="rok">ENCODER</span><span class="rov" id="lastenc">&ndash;</span></div>
        <div class="ro"><span class="rok">BUTTON</span><span class="rov" id="lastbtn">&ndash;</span></div>
      </div>
    </div>
    <div>
      <div class="sh">raw USB frame <small>— changed bytes lit; press any button to decode</small></div>
      <div class="bytes" id="bytes"></div>
      <div class="note">
        fader<span class="swatch b"></span>your hand (physical) &nbsp;
        <span class="swatch a"></span>motor target (from Logic)
      </div>
    </div>
  </aside>
</div>
<script>
(function(){
  var MODES=['PAN','SEND','EQ','PLUGIN','AUTO'],FK=['F1','F2','F3','F4'],
      NAV=['TRACKPREV','TRACK','TRACKNEXT','LOOP','FLIP'],
      TR=['REWIND','FASTFORWARD','STOP','PLAY','RECORD'];
  function mk(row,names){names.forEach(function(n){var d=document.createElement('div');d.className='k';d.id='k-'+n;d.textContent=n.replace('TRACKPREV','\\u25c4').replace('TRACKNEXT','\\u25ba').replace('FASTFORWARD','\\u25b6\\u25b6').replace('REWIND','\\u25c0\\u25c0').replace('STOP','\\u25a0').replace('PLAY','\\u25b6').replace('RECORD','\\u25cf').replace('PLUGIN','PLUG');row.appendChild(d);});}
  mk(document.getElementById('modes'),MODES);
  mk(document.getElementById('fkeys'),FK);
  mk(document.getElementById('nav'),NAV);
  mk(document.getElementById('transport'),TR);
  var tb=document.getElementById('strips');
  for(var i=0;i<8;i++){var st=document.createElement('div');st.className='strip';st.id='s'+i;
    st.innerHTML='<div class="track"><i id="sf'+i+'"></i></div><div class="ring" id="sr'+i+'">\\u00b7</div><div class="idx">'+i+'</div>';tb.appendChild(st);}
  var bytesEl=document.getElementById('bytes');
  for(var b=0;b<12;b++){var bd=document.createElement('div');bd.className='byte';bd.id='byte'+b;bd.innerHTML='<div class="i">'+b+'</div><div class="v" id="by'+b+'">00</div>';bytesEl.appendChild(bd);}
  var lastPkt=[],lastEncN=-1;
  function led(id,on){var e=document.getElementById(id);if(e)e.classList.toggle('on',!!on);}
  function render(s){
    // fader — amber motor target + blue ghost of the physical hand position
    var cap=document.getElementById('cap'),fill=document.getElementById('faderfill');
    if(s.faderTarget!=null){var pct=Math.max(0,Math.min(100,s.faderTarget/255*100));
      cap.style.bottom='calc('+pct+'% - 13px)';fill.style.height=pct+'%';
      document.getElementById('fadval').textContent=s.faderTarget;}
    cap.classList.toggle('touch',!!s.touching);
    var gh=document.getElementById('faderghost');
    if(s.faderInput!=null){var gp=Math.max(0,Math.min(100,s.faderInput/255*100));gh.style.display='block';gh.style.bottom='calc('+gp+'% + 8px)';}else{gh.style.display='none';}
    // lights
    var L=s.lights||{};
    ['TRACKREC','TRACKSOLO','TRACKMUTE','SHIFT'].forEach(function(n){led('b-'+n,L[n]);});
    led('d-ANYSOLO',L.ANYSOLO);led('d-WRITE',L.WRITE);led('d-READ',L.READ);
    MODES.concat(FK,NAV,TR).forEach(function(n){led('k-'+n,L[n]);});
    // lcd
    if(s.lcd){document.getElementById('lcd0').textContent=(s.lcd[0]||'').padEnd(16).slice(0,16)||' ';
      document.getElementById('lcd1').textContent=(s.lcd[1]||'').padEnd(16).slice(0,16)||' ';}
    // encoder tick — nudge toward the last delta's direction
    if(s.lastEncoder&&s.lastEncoder.n!==lastEncN){lastEncN=s.lastEncoder.n;var k=document.getElementById('k'+s.lastEncoder.index);if(k){var t=k.querySelector('.tick');
      var a=(parseFloat(k.dataset.a||'0'))+(s.lastEncoder.delta*14);k.dataset.a=a;t.style.transform='rotate('+a+'deg)';}}
    // mixer strips
    for(var i=0;i<8;i++){var fv=s.stripFaders&&s.stripFaders[i]!=null?s.stripFaders[i]:null;
      var rv=s.vpotRings&&s.vpotRings[i]!=null?s.vpotRings[i]:null;
      document.getElementById('sf'+i).style.height=(fv==null?0:(fv/16383*100))+'%';
      document.getElementById('sr'+i).textContent=rv==null?'\\u00b7':rv;
      document.getElementById('s'+i).classList.toggle('sel',i===s.selectedStrip);}
    document.getElementById('selstrip').textContent=s.selectedStrip;
    if(s.lastEncoder)document.getElementById('lastenc').textContent='enc'+s.lastEncoder.index+' \\u0394'+s.lastEncoder.delta+' \\u2192 CC'+s.lastEncoder.cc+' (V-Pot'+(s.lastEncoder.cc-15)+')';
    if(s.lastButton)document.getElementById('lastbtn').textContent=s.lastButton.name+' '+(s.lastButton.pressed?'\\u25cf down':'\\u25cb up');
    if(s.packet){for(var b=0;b<12;b++){var v=s.packet[b]||0;document.getElementById('by'+b).textContent=('0'+v.toString(16)).slice(-2);var el=document.getElementById('byte'+b);el.classList.toggle('nz',v!==0);el.classList.toggle('chg',lastPkt.length===12&&lastPkt[b]!==v);}lastPkt=s.packet.slice();}
    if(s.health){var h=s.health;
      document.getElementById('h-device').className='chip '+(h.device?'ok':'bad');
      document.getElementById('h-logic').className='chip '+(h.logic?'ok':'bad');
      document.getElementById('h-in').textContent=h.inRate;
      document.getElementById('h-fb').textContent=h.fbRate;
      var m=Math.floor(h.uptime/60),sec=h.uptime%60;document.getElementById('h-up').textContent=(m?m+'m ':'')+sec+'s';
      var pl=document.getElementById('h-pulse');pl.classList.add('beat');setTimeout(function(){pl.classList.remove('beat');},140);
    }
  }
  var vb=document.getElementById('vegasBtn');
  if(vb)vb.addEventListener('click',function(){
    vb.classList.add('busy');
    fetch('/command',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"name":"vegas"}'}).catch(function(){});
    setTimeout(function(){vb.classList.remove('busy');},11000);
  });
  var es=new EventSource('/events');
  es.onmessage=function(e){var c=document.getElementById('conn');c.textContent='\\u25cf live';c.style.color='#37d98a';render(JSON.parse(e.data));};
  es.onerror=function(){var c=document.getElementById('conn');c.textContent='\\u25cb disconnected';c.style.color='#ff5a2c';};
})();
</script>
</body></html>`;

module.exports = { createDashboard };
