// Red ink background: a small stable-fluids simulation on the GPU, painted by the pointer.
// Raw WebGL, no libraries. Desktop only; phones and reduced-motion get a static background.
(function () {
  var root = document.documentElement;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (reduced || !fine) { root.classList.add('fluid-static'); return; }

  var canvas = document.createElement('canvas');
  canvas.className = 'fluid';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.insertBefore(canvas, document.body.firstChild);

  var params = { alpha: false, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false };
  var gl = canvas.getContext('webgl2', params);
  var isGL2 = !!gl;
  if (!gl) gl = canvas.getContext('webgl', params) || canvas.getContext('experimental-webgl', params);
  if (!gl) return fail();

  var halfFloat, linear;
  if (isGL2) {
    if (!gl.getExtension('EXT_color_buffer_float')) return fail();
    linear = gl.getExtension('OES_texture_float_linear') || true; // half-float linear filtering is core in WebGL2
    halfFloat = gl.HALF_FLOAT;
  } else {
    var hf = gl.getExtension('OES_texture_half_float');
    if (!hf) return fail();
    halfFloat = hf.HALF_FLOAT_OES;
    linear = gl.getExtension('OES_texture_half_float_linear');
  }
  var RGBA = isGL2 ? gl.RGBA16F : gl.RGBA;
  if (!canRender(RGBA, gl.RGBA, halfFloat)) return fail();

  function fail() {
    root.classList.add('fluid-static');
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  function canRender(internal, format, type) {
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, 4, 4, 0, format, type, null);
    var f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.deleteFramebuffer(f); gl.deleteTexture(t);
    return ok;
  }

  // ---- shaders ----
  var VERT = 'precision highp float;attribute vec2 aPos;varying vec2 vUv,vL,vR,vT,vB;uniform vec2 texelSize;' +
    'void main(){vUv=aPos*.5+.5;vL=vUv-vec2(texelSize.x,0.);vR=vUv+vec2(texelSize.x,0.);vT=vUv+vec2(0.,texelSize.y);vB=vUv-vec2(0.,texelSize.y);gl_Position=vec4(aPos,0.,1.);}';
  var HEAD = 'precision highp float;precision highp sampler2D;varying vec2 vUv,vL,vR,vT,vB;uniform vec2 texelSize;';
  var FRAG = {
    clear: HEAD + 'uniform sampler2D uTexture;uniform float value;void main(){gl_FragColor=value*texture2D(uTexture,vUv);}',
    splat: HEAD + 'uniform sampler2D uTarget;uniform float aspect,radius;uniform vec3 color;uniform vec2 point;' +
      'void main(){vec2 p=vUv-point;p.x*=aspect;vec3 s=exp(-dot(p,p)/radius)*color;gl_FragColor=vec4(texture2D(uTarget,vUv).xyz+s,1.);}',
    advect: HEAD + 'uniform sampler2D uVelocity,uSource;uniform vec2 dyeTexelSize;uniform float dt,dissipation,maxC;' +
      (linear ? '' : 'vec4 bil(sampler2D s,vec2 uv,vec2 ts){vec2 st=uv/ts-.5;vec2 i=floor(st);vec2 f=fract(st);' +
        'vec4 a=texture2D(s,(i+vec2(.5,.5))*ts),b=texture2D(s,(i+vec2(1.5,.5))*ts),c=texture2D(s,(i+vec2(.5,1.5))*ts),d=texture2D(s,(i+vec2(1.5,1.5))*ts);' +
        'return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}') +
      'void main(){' +
      (linear ? 'vec2 c=vUv-dt*texture2D(uVelocity,vUv).xy*texelSize;vec4 r=texture2D(uSource,c);'
              : 'vec2 c=vUv-dt*bil(uVelocity,vUv,texelSize).xy*texelSize;vec4 r=bil(uSource,c,dyeTexelSize);') +
      'r/=1.+dissipation*dt;float m=max(r.r,max(r.g,r.b));if(m>maxC)r.rgb*=maxC/m;gl_FragColor=r;}',
    divergence: HEAD + 'uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).x,R=texture2D(uVelocity,vR).x,T=texture2D(uVelocity,vT).y,B=texture2D(uVelocity,vB).y;' +
      'vec2 C=texture2D(uVelocity,vUv).xy;if(vL.x<0.)L=-C.x;if(vR.x>1.)R=-C.x;if(vT.y>1.)T=-C.y;if(vB.y<0.)B=-C.y;gl_FragColor=vec4(.5*(R-L+T-B),0.,0.,1.);}',
    curl: HEAD + 'uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).y,R=texture2D(uVelocity,vR).y,T=texture2D(uVelocity,vT).x,B=texture2D(uVelocity,vB).x;' +
      'gl_FragColor=vec4(.5*(R-L-T+B),0.,0.,1.);}',
    vorticity: HEAD + 'uniform sampler2D uVelocity,uCurl;uniform float curl,dt;void main(){float L=texture2D(uCurl,vL).x,R=texture2D(uCurl,vR).x,T=texture2D(uCurl,vT).x,B=texture2D(uCurl,vB).x,C=texture2D(uCurl,vUv).x;' +
      'vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L));f/=length(f)+.0001;f*=curl*C;f.y*=-1.;vec2 v=texture2D(uVelocity,vUv).xy+f*dt;gl_FragColor=vec4(clamp(v,-1000.,1000.),0.,1.);}',
    pressure: HEAD + 'uniform sampler2D uPressure,uDivergence;void main(){float L=texture2D(uPressure,vL).x,R=texture2D(uPressure,vR).x,T=texture2D(uPressure,vT).x,B=texture2D(uPressure,vB).x;' +
      'gl_FragColor=vec4((L+R+B+T-texture2D(uDivergence,vUv).x)*.25,0.,0.,1.);}',
    gradient: HEAD + 'uniform sampler2D uPressure,uVelocity;void main(){float L=texture2D(uPressure,vL).x,R=texture2D(uPressure,vR).x,T=texture2D(uPressure,vT).x,B=texture2D(uPressure,vB).x;' +
      'vec2 v=texture2D(uVelocity,vUv).xy-vec2(R-L,T-B);gl_FragColor=vec4(v,0.,1.);}',
    display: HEAD + 'uniform sampler2D uTexture;uniform vec3 bg;' +
      'float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}' +
      'void main(){vec3 c=texture2D(uTexture,vUv).rgb;' +
      'vec2 o=texelSize*1.5;float dx=length(texture2D(uTexture,vUv+vec2(o.x,0.)).rgb)-length(texture2D(uTexture,vUv-vec2(o.x,0.)).rgb);' +
      'float dy=length(texture2D(uTexture,vUv+vec2(0.,o.y)).rgb)-length(texture2D(uTexture,vUv-vec2(0.,o.y)).rgb);' +
      'vec3 n=normalize(vec3(dx*2.5,dy*2.5,1.));vec3 l=normalize(vec3(-.5,.6,.65));float dif=clamp(dot(n,l),0.,1.);' +
      'float ink=clamp(max(c.r,max(c.g,c.b)),0.,1.);float spec=pow(max(dot(reflect(-l,n),vec3(0.,0.,1.)),0.),30.)*ink*.2;' +
      'vec3 col=c*(.5+.75*dif)+spec;col=1.-exp(-2.1*col);vec3 o2=1.-(1.-bg)*(1.-col);' +
      'o2+=(h(gl_FragCoord.xy)-.5)/255.;gl_FragColor=vec4(o2,1.);}'
  };

  function compile(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var vs = compile(gl.VERTEX_SHADER, VERT);
  function program(src) {
    var p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, src));
    gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p: p, u: u };
  }
  var P;
  try { P = {}; Object.keys(FRAG).forEach(function (k) { P[k] = program(FRAG[k]); }); }
  catch (e) { return fail(); }

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  function blit(target) {
    if (target) { gl.viewport(0, 0, target.w, target.h); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo); }
    else { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }
  function use(prog) { gl.useProgram(prog.p); return prog.u; }

  function fbo(w, h) {
    gl.activeTexture(gl.TEXTURE0);
    var t = gl.createTexture(), filter = linear ? gl.LINEAR : gl.NEAREST;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, RGBA, w, h, 0, gl.RGBA, halfFloat, null);
    var f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex: t, fbo: f, w: w, h: h, tx: 1 / w, ty: 1 / h,
      attach: function (id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, t); return id; } };
  }
  function dbl(w, h) {
    var a = fbo(w, h), b = fbo(w, h);
    return { w: w, h: h, tx: a.tx, ty: a.ty, get read() { return a; }, get write() { return b; }, swap: function () { var t = a; a = b; b = t; } };
  }
  function free(o) { if (!o) return; [o.read || o, o.write].forEach(function (x) { if (x) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fbo); } }); }
  function res(n) {
    var a = gl.drawingBufferWidth / gl.drawingBufferHeight; if (a < 1) a = 1 / a;
    var big = Math.round(n * a), small = Math.round(n);
    return gl.drawingBufferWidth > gl.drawingBufferHeight ? [big, small] : [small, big];
  }

  var velocity, dye, divergence, curlT, pressure;
  function build() {
    var s = res(window.innerWidth < 1100 ? 112 : 144), d = res(window.innerWidth < 1100 ? 420 : 560);
    var oldDye = dye;
    [velocity, divergence, curlT, pressure].forEach(free);
    velocity = dbl(s[0], s[1]); pressure = dbl(s[0], s[1]);
    divergence = fbo(s[0], s[1]); curlT = fbo(s[0], s[1]);
    dye = dbl(d[0], d[1]);
    if (oldDye) { // keep the painting across resizes
      var u = use(P.clear); gl.uniform2f(u.texelSize, dye.tx, dye.ty);
      gl.uniform1i(u.uTexture, oldDye.read.attach(0)); gl.uniform1f(u.value, 1); blit(dye.write); dye.swap();
      free(oldDye);
    }
  }
  function size() {
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    var w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    if (canvas.width === w && canvas.height === h) return false;
    canvas.width = w; canvas.height = h; return true;
  }
  size(); build();

  // ---- palette: site reds only ----
  var REDS = [[1, .14, .12], [1, .06, .08], [.9, .02, .08], [1, .22, .16]];
  var hueT = 0;
  function red(k) { hueT += k; var i = Math.floor(hueT) % REDS.length, j = (i + 1) % REDS.length, f = hueT % 1;
    return REDS[i].map(function (v, n) { return v + (REDS[j][n] - v) * f; }); }

  function splat(x, y, dx, dy, c, r) {
    var aspect = canvas.width / canvas.height, rad = (r || .0022) * (aspect > 1 ? aspect : 1);
    var u = use(P.splat);
    gl.uniform2f(u.texelSize, velocity.tx, velocity.ty);
    gl.uniform1i(u.uTarget, velocity.read.attach(0)); gl.uniform1f(u.aspect, aspect);
    gl.uniform2f(u.point, x, y); gl.uniform3f(u.color, dx, dy, 0); gl.uniform1f(u.radius, rad * 1.6);
    blit(velocity.write); velocity.swap();
    gl.uniform1i(u.uTarget, dye.read.attach(0)); gl.uniform3f(u.color, c[0], c[1], c[2]); gl.uniform1f(u.radius, rad);
    blit(dye.write); dye.swap();
  }

  function step(dt) {
    var u;
    u = use(P.curl); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); blit(curlT);
    u = use(P.vorticity); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform1i(u.uVelocity, velocity.read.attach(0));
    gl.uniform1i(u.uCurl, curlT.attach(1)); gl.uniform1f(u.curl, 24); gl.uniform1f(u.dt, dt); blit(velocity.write); velocity.swap();
    u = use(P.divergence); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); blit(divergence);
    u = use(P.clear); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform1i(u.uTexture, pressure.read.attach(0)); gl.uniform1f(u.value, .8); blit(pressure.write); pressure.swap();
    u = use(P.pressure); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform1i(u.uDivergence, divergence.attach(0));
    for (var i = 0; i < 18; i++) { gl.uniform1i(u.uPressure, pressure.read.attach(1)); blit(pressure.write); pressure.swap(); }
    u = use(P.gradient); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform1i(u.uPressure, pressure.read.attach(0));
    gl.uniform1i(u.uVelocity, velocity.read.attach(1)); blit(velocity.write); velocity.swap();
    u = use(P.advect); gl.uniform2f(u.texelSize, velocity.tx, velocity.ty); gl.uniform2f(u.dyeTexelSize, velocity.tx, velocity.ty);
    var v = velocity.read.attach(0); gl.uniform1i(u.uVelocity, v); gl.uniform1i(u.uSource, v);
    gl.uniform1f(u.dt, dt); gl.uniform1f(u.dissipation, .22); gl.uniform1f(u.maxC, 1e4); blit(velocity.write); velocity.swap();
    gl.uniform2f(u.dyeTexelSize, dye.tx, dye.ty);
    gl.uniform1i(u.uVelocity, velocity.read.attach(0)); gl.uniform1i(u.uSource, dye.read.attach(1));
    gl.uniform1f(u.dissipation, .6); gl.uniform1f(u.maxC, 2.6); blit(dye.write); dye.swap();
  }
  function render() {
    var u = use(P.display);
    gl.uniform2f(u.texelSize, dye.tx, dye.ty); gl.uniform1i(u.uTexture, dye.read.attach(0));
    gl.uniform3f(u.bg, .075, .075, .086);
    blit(null);
  }

  // ---- pointer ----
  var last = null, path = [];
  window.addEventListener('pointermove', function (e) {
    var x = e.clientX / window.innerWidth, y = 1 - e.clientY / window.innerHeight;
    if (last) path.push([last[0], last[1], x, y]);
    last = [x, y]; idle = 0;
  }, { passive: true });
  document.addEventListener('pointerleave', function () { last = null; });
  window.addEventListener('pointerdown', function (e) {
    var x = e.clientX / window.innerWidth, y = 1 - e.clientY / window.innerHeight;
    for (var i = 0; i < 9; i++) { var a = i / 9 * Math.PI * 2; splat(x, y, Math.cos(a) * 260, Math.sin(a) * 260, red(.11).map(function (v) { return v * .35; }), .0009); }
  }, { passive: true });

  function strokes() {
    if (!path.length) return;
    var a = path[0], b = path[path.length - 1]; path = [];
    var x0 = a[0], y0 = a[1], x1 = b[2], y1 = b[3];
    var dx = x1 - x0, dy = y1 - y0, dist = Math.hypot(dx * canvas.width / canvas.height, dy);
    if (dist < 1e-5) return;
    var n = Math.min(5, Math.max(1, Math.ceil(dist / .02)));
    var fx = Math.max(-0.06, Math.min(0.06, dx)) * 5200 / n, fy = Math.max(-0.06, Math.min(0.06, dy)) * 5200 / n;
    var amt = Math.min(1.6, dist * 13) / n;
    for (var i = 1; i <= n; i++) {
      var t = i / n, c = red(dist * 1.5 / n).map(function (v) { return v * amt; });
      splat(x0 + dx * t, y0 + dy * t, fx, fy, c);
    }
  }

  // ---- opening + idle drift ----
  function opening() {
    for (var i = 0; i < 4; i++) splat(.15 + Math.random() * .7, .2 + Math.random() * .6, 0, 0, red(.7).map(function (v) { return v * .22; }), .03);
    var jets = window.innerWidth > window.innerHeight ? 4 : 3;
    for (var j = 0; j < jets; j++) queue.push({ t: j * .12, x: (j + .5) / jets + (Math.random() - .5) * .08, life: .65 });
  }
  var queue = [], clock = 0, idle = 0, ang = 0;
  function emitters(dt) {
    queue.forEach(function (q) {
      if (clock >= q.t && q.life > 0) { q.life -= dt; splat(q.x, .02, 0, 700, red(.02).map(function (v) { return v * .12; }), .0012); }
    });
    queue = queue.filter(function (q) { return q.life > 0; });
    idle += dt;
    if (idle > 3) { // keep a slow wisp alive when nobody moves the mouse
      ang += dt * .45;
      var x = .5 + Math.cos(ang) * .32, y = .5 + Math.sin(ang * 1.3) * .28;
      splat(x, y, -Math.sin(ang) * 90, Math.cos(ang * 1.3) * 90, red(.004).map(function (v) { return v * .035; }), .0016);
    }
  }

  var prev = performance.now(), raf = 0;
  function frame(now) {
    raf = 0;
    var dt = Math.min((now - prev) / 1000, 1 / 30); prev = now; clock += dt;
    if (size()) build();
    emitters(dt); strokes(); step(dt); render();
    if (!document.hidden) raf = requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !raf) { prev = performance.now(); raf = requestAnimationFrame(frame); }
  });
  opening();
  root.classList.add('fluid-on');
  raf = requestAnimationFrame(frame);
})();
