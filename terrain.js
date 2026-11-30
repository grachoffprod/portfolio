// Background: a dot-grid terrain seen in perspective, flying slowly toward the viewer.
// Raw WebGL points, no libraries, no textures. Colors: black ground, red slopes, white peaks.
(function () {
  var root = document.documentElement;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var phone = window.matchMedia('(max-width: 820px)').matches || !window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  var canvas = document.createElement('canvas');
  canvas.className = 'terrain';
  canvas.setAttribute('aria-hidden', 'true');
  var veil = document.createElement('div');
  veil.className = 'terrain-veil';
  veil.setAttribute('aria-hidden', 'true');
  document.body.insertBefore(veil, document.body.firstChild);
  document.body.insertBefore(canvas, document.body.firstChild);

  var gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false });
  if (!gl) { canvas.remove(); veil.remove(); return; }

  // Grid: phones get far fewer, wider-spaced points.
  var COLS = phone ? 120 : 340, ROWS = phone ? 150 : 224;
  var DX = 0.036, DZ = phone ? 0.06 : 0.04, ZFAR = -7.6;
  var FOCAL = 2.14, PITCH = 0.5, CAMY = 1.55, CAMZ = 2.2;

  var VS = [
    'precision highp float;',
    'attribute vec2 aGrid;',
    'const float ZF=' + ZFAR.toFixed(2) + ';',
    'uniform float uFly,uTime,uAspect,uDpr,uCamX,uDX,uDZ,uCols,uGrow;',
    'uniform vec2 uPtr;uniform float uPtrOn;uniform vec3 uRing;',
    'varying vec3 vCol;varying float vA;',
    'float height(vec2 p){',
    ' vec2 q=p+0.35*vec2(sin(0.9*p.y+1.3),sin(0.8*p.x+2.1));',
    ' float h=0.42*sin(0.55*q.x+0.3)*sin(0.47*q.y+1.7)+0.26*sin(1.13*q.x-0.71*q.y+2.2)',
    '  +0.2*(1.0-2.0*abs(sin(0.85*q.x+1.2*q.y+0.7)))+0.12*sin(2.17*q.x+1.63*q.y+0.5)*sin(1.31*q.y-0.8)',
    '  +0.07*sin(4.1*q.x-3.3*q.y+1.1)+0.04*sin(7.9*q.x+6.7*q.y+3.0);',
    ' return pow(clamp(0.5*h+0.5,0.0,1.0),1.6);}',
    'void main(){',
    ' float steps=floor(uFly/uDZ);',
    ' float x=(aGrid.x-uCols*0.5)*uDX;',
    ' float z=ZF+(aGrid.y+fract(uFly/uDZ))*uDZ;',
    ' vec2 g=vec2(x,(aGrid.y-steps)*uDZ);',
    ' float h=height(g);',
    ' float nz=clamp((z-ZF)/9.0,0.0,1.0);',
    ' float grow=clamp((nz-(1.0-uGrow*1.25))*4.0,0.0,1.0);',
    ' vec2 d2=vec2(x,z)-uPtr;float bump=exp(-2.6*dot(d2,d2))*uPtrOn;',
    ' float rd=length(vec2(x,z)-uRing.xy);float fr=rd-2.4*uRing.z;',
    ' float ring=uRing.z<0.0?0.0:exp(-5.0*fr*fr)*exp(-1.1*uRing.z);',
    ' float y=h*1.2*grow+0.4*bump+0.22*ring;',
    ' vec3 r=vec3(x-uCamX,y-' + CAMY.toFixed(2) + ',z-' + CAMZ.toFixed(2) + ');',
    ' float cp=cos(' + PITCH.toFixed(2) + '),sp=sin(' + PITCH.toFixed(2) + ');',
    ' float yc=r.y*cp-r.z*sp;float depth=-r.y*sp-r.z*cp;',
    ' if(depth<0.15){gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;vA=0.0;return;}',
    ' gl_Position=vec4(' + FOCAL.toFixed(2) + '*r.x/depth/uAspect,' + FOCAL.toFixed(2) + '*yc/depth,0.0,1.0);',
    ' float contour=smoothstep(0.16,0.02,abs(fract(11.0*h)-0.5));',
    ' float scanZ=1.3-fract(uTime/7.0)*9.0;float scan=exp(-pow((z-scanZ)/0.16,2.0));',
    ' gl_PointSize=(1.35+5.6/depth)*uDpr*(1.0+0.6*contour+0.7*scan+0.8*bump+0.9*ring);',
    // ramp: ink indigo low, blueberry mid, pale blue peaks
    ' vec3 lo=vec3(0.16,0.21,0.33),mid=vec3(0.36,0.48,0.72),hi=vec3(0.82,0.88,0.98);',
    ' vec3 c=h<0.45?mix(lo,mid,smoothstep(0.05,0.45,h)):mix(mid,hi,smoothstep(0.45,0.95,h));',
    ' c*=0.55+1.25*contour;',
    ' c=mix(c,vec3(1.0),clamp(0.55*scan+0.5*ring+0.35*bump,0.0,0.9));',
    ' float a=min(1.0,3.4/pow(depth,1.3))*smoothstep(ZF,ZF+2.5,z);',
    ' vCol=c;vA=a*0.55;',
    '}'].join('\n');
  var FS = 'precision mediump float;varying vec3 vCol;varying float vA;' +
    'void main(){float d=length(gl_PointCoord-0.5);float a=smoothstep(0.5,0.18,d)*vA;if(a<0.01)discard;gl_FragColor=vec4(vCol*a,1.0);}';

  function sh(t, s) { var o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
    if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }
  var prog = gl.createProgram();
  try { gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); }
  catch (e) { canvas.remove(); veil.remove(); return; }
  gl.bindAttribLocation(prog, 0, 'aGrid');
  gl.linkProgram(prog);
  gl.useProgram(prog);
  var U = {};
  ['uFly', 'uTime', 'uAspect', 'uDpr', 'uCamX', 'uDX', 'uDZ', 'uCols', 'uGrow', 'uPtr', 'uPtrOn', 'uRing'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });

  var data = new Float32Array(COLS * ROWS * 2), k = 0;
  for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) { data[k++] = c; data[k++] = r; }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.uniform1f(U.uDX, DX); gl.uniform1f(U.uDZ, DZ); gl.uniform1f(U.uCols, COLS);

  var dpr = 1;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.5);
    var w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform1f(U.uAspect, w / h); gl.uniform1f(U.uDpr, dpr);
  }
  resize();
  window.addEventListener('resize', function () { resize(); if (!raf) draw(); });

  // Pointer → ground plane (same camera numbers as the shader).
  var ptr = { x: 0, z: -1.5 }, target = null, ptrOn = 0, camX = 0, camT = 0, idle = 0;
  function groundHit(cx, cy) {
    var nx = (cx / window.innerWidth) * 2 - 1, ny = 1 - (cy / window.innerHeight) * 2;
    var aspect = window.innerWidth / window.innerHeight;
    var dxc = nx * aspect / FOCAL, dyc = ny / FOCAL;
    var cp = Math.cos(PITCH), sp = Math.sin(PITCH);
    // world dir = right*dxc + up*dyc + forward*1
    var wx = dxc, wy = dyc * cp - sp, wz = -dyc * sp - cp;
    if (wy > -0.02) return null;
    var t = -CAMY / wy;
    return { x: camX + wx * t, z: CAMZ + wz * t, nx: nx };
  }
  if (!phone && !reduced) {
    window.addEventListener('pointermove', function (e) {
      var h = groundHit(e.clientX, e.clientY + window.scrollY * 0); idle = 0;
      target = h; if (h) camT = h.nx * 0.25;
      if (reduced && !raf) draw();
    }, { passive: true });
    document.addEventListener('pointerleave', function () { target = null; });
    window.addEventListener('pointerdown', function (e) {
      var h = groundHit(e.clientX, e.clientY);
      if (h) ring = { x: h.x, z: h.z, t: 0 };
    }, { passive: true });
  }
  var ring = null;

  var fly = 0, time = 0, grow = reduced ? 1 : 0, last = performance.now(), raf = 0;
  function draw() {
    gl.clearColor(0.118, 0.122, 0.149, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(U.uFly, fly); gl.uniform1f(U.uTime, time); gl.uniform1f(U.uGrow, grow);
    gl.uniform1f(U.uCamX, camX);
    gl.uniform2f(U.uPtr, ptr.x, ptr.z); gl.uniform1f(U.uPtrOn, ptrOn);
    gl.uniform3f(U.uRing, ring ? ring.x : 0, ring ? ring.z : 0, ring ? ring.t : -1);
    gl.drawArrays(gl.POINTS, 0, COLS * ROWS);
  }
  function frame(now) {
    raf = 0;
    var dt = Math.min((now - last) / 1000, 1 / 20); last = now;
    time += dt; fly += 0.16 * dt; grow = Math.min(1, grow + dt / 2.4);
    idle += dt;
    var goal = target;
    if (!goal && idle > 3 && !phone) { // slow survey pattern when nobody moves the mouse
      var a = time * 0.25; goal = { x: Math.sin(a) * 1.8, z: -1.6 + Math.sin(a * 0.7) * 0.9 };
    }
    var e = 1 - Math.exp(-9 * dt);
    if (goal) { ptr.x += (goal.x - ptr.x) * e; ptr.z += (goal.z - ptr.z) * e; ptrOn += (1 - ptrOn) * e; }
    else ptrOn += (0 - ptrOn) * e;
    camX += (camT - camX) * (1 - Math.exp(-2 * dt));
    if (ring) { ring.t += dt; if (ring.t > 4) ring = null; }
    // Fade the field a little as the page scrolls past the top section.
    canvas.style.opacity = String(1 - Math.min(0.55, window.scrollY / 1400));
    draw();
    if (!document.hidden) raf = requestAnimationFrame(frame);
  }
  root.classList.add('terrain-on');
  if (reduced) { draw(); return; }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  raf = requestAnimationFrame(frame);
})();
