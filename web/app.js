(function () {
  'use strict';

  function element(id) { return document.getElementById(id); }
  function clamp(value, low, high) { return Math.min(high, Math.max(low, value)); }
  function mix(from, to, ratio) { return from + (to - from) * ratio; }
  function px(value) { return Math.round(value * 100) / 100 + 'px'; }

  var viewport = document.querySelector('.viewport');
  var plane = element('plane');
  var orbit = element('orbit');
  var thickness = element('thickness');
  var hue = element('hue');
  var light = element('light');
  var add = element('add');
  var specimen = element('specimen');
  var motion = element('motion');
  var shapes = element('shapes');
  var shapeButtons = shapes.querySelectorAll('button');
  var origins = [element('origin-a'), element('origin-b'), element('origin-c'), element('origin-d')];
  var bubbleLayer = element('bubbles');
  var renderer = new window.GlassOptics(element('optics'));
  var native = window.SWAGlassNative;
  var sensor = Boolean(native && native.hasTilt());
  var touch = sensor || Boolean(native) || 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  var requestFrame = window.requestAnimationFrame || window.webkitRequestAnimationFrame || function (fn) { window.setTimeout(fn, 16); };
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var spectrum = [[0, '#00a9e6'], [.19, '#365be5'], [.37, '#c72fac'], [.55, '#ee3275'], [.71, '#f56a49'], [.85, '#f2d847'], [1, '#46be78']];
  var layout;
  var framePending = false;
  var gesture = null;
  var suppressMouseUntil = 0;
  var nextBubble = 0;
  var bubbles = [];
  var state = {
    shape: 'capsule', lit: true, motion: true,
    pitch: 0, roll: 0, sensorPitch: 0, sensorRoll: 0, hoverPitch: 0, hoverRoll: 0,
    lensX: null, lensY: null, currentLens: null, pulseAt: 0, addAt: 0, switchPosition: 1
  };

  function position(node, x, y, width, height) {
    node.style.left = px(x);
    node.style.top = px(y);
    if (width !== undefined) node.style.width = px(width);
    if (height !== undefined) node.style.height = px(height);
  }

  function transform(node, value) {
    node.style.transform = value;
    node.style.webkitTransform = value;
  }

  function sizeScene() {
    var width = plane.clientWidth;
    var height = plane.clientHeight;
    var compact = width < 530;
    var narrow = width < 390;
    var edge = Math.round(width * (narrow ? .14 : .13));
    var bar1Y = Math.round(height * .205);
    var bar2Y = Math.round(height * .395);
    var bar2X = Math.round(width * (narrow ? .36 : .4));
    var railW = compact ? 51 : 65;
    var railH = clamp(height * .285, 126, 197);
    var buttonSize = compact ? 48 : 62;
    var switchW = compact ? 82 : 119;
    var switchH = compact ? 32 : 43;
    var switchX = Math.round(width * (narrow ? .64 : .69));
    var switchY = Math.round(height * .606);
    layout = {
      w: width, h: height, compact: compact, grid: compact ? 27 : 34,
      bar1: { x: edge, y: bar1Y, width: width * (compact ? .68 : .62), height: compact ? 7 : 9 },
      bar2: { x: bar2X, y: bar2Y, width: width * (compact ? .51 : .49), height: compact ? 15 : 21 },
      rail: { x: edge - (compact ? 12 : 5), y: height * .345, width: railW, height: railH },
      add: { x: width * (narrow ? .42 : .43) - buttonSize / 2, y: height * .575, width: buttonSize, height: buttonSize },
      switch: { x: switchX, y: switchY, width: switchW, height: switchH }
    };
    var first = layout.bar1;
    var second = layout.bar2;
    var rail = layout.rail;
    var button = layout.add;
    position(element('thickness-label'), first.x, first.y - 52);
    position(element('hue-label'), second.x, second.y - 49);
    position(thickness, first.x - 12, first.y - 28, first.width + 24, 61);
    position(hue, second.x - 12, second.y - 24, second.width + 24, 58);
    position(shapes, rail.x, rail.y, rail.width, rail.height);
    position(add, button.x, button.y, button.width, button.height);
    position(element('add-label'), button.x - 16, button.y + button.height + 5, button.width + 32);
    position(light, switchX - 6, switchY - 12, switchW + 12, switchH + 20);
    position(element('light-label'), switchX - 12, switchY + switchH + 9, switchW + 24);
    requestPaint();
  }

  function requestPaint() {
    if (!framePending) {
      framePending = true;
      requestFrame.call(window, paint);
    }
  }

  function tintAt(value) {
    for (var i = 1; i < spectrum.length; i++) {
      if (value <= spectrum[i][0]) {
        var previous = spectrum[i - 1];
        var stop = spectrum[i];
        var percent = (value - previous[0]) / (stop[0] - previous[0]);
        var color = '#';
        for (var j = 1; j < 6; j += 2) {
          var channel = Math.round(mix(parseInt(previous[1].substr(j, 2), 16), parseInt(stop[1].substr(j, 2), 16), percent));
          color += ('0' + channel.toString(16)).slice(-2);
        }
        return color;
      }
    }
    return spectrum[spectrum.length - 1][1];
  }

  function thumb(bar, value, width, height, tint) {
    return { x: bar.x + bar.width * value - width / 2, y: bar.y + bar.height / 2 - height * .63, width: width, height: height, tint: tint };
  }

  function lensTarget() {
    var width = layout.compact ? 123 : clamp(layout.w * .24, 143, 213);
    var height = layout.compact ? 59 : clamp(layout.h * .14, 68, 105);
    var radius = height / 2;
    if (state.shape === 'circle') {
      width = height = layout.compact ? 76 : 105;
      radius = width / 2;
    } else if (state.shape === 'square') {
      width = height = layout.compact ? 75 : 102;
      radius = width * .235;
    }
    var x = (state.lensX === null ? .54 : state.lensX) * layout.w;
    var y = (state.lensY === null ? .823 : state.lensY) * layout.h;
    x = clamp(x, width / 2 + 9, layout.w - width / 2 - 9);
    y = clamp(y, height / 2 + 34, layout.h - height / 2 - 33);
    return { x: x, y: y, width: width, height: height, radius: radius };
  }

  function kick(start, now, duration) {
    if (start === 0 || reducedMotion) return 0;
    var progress = clamp((now - start) / duration, 0, 1);
    return Math.sin(Math.PI * progress) * (1 - progress * .35);
  }

  function formatAngle(value) {
    var angle = Math.round(value);
    return (angle < 0 ? '−' : '+') + ('0' + Math.abs(angle)).slice(-2) + '°';
  }

  function paint() {
    framePending = false;
    if (!layout.w || !layout.h) return;
    var now = Date.now();
    var target = lensTarget();
    var current = state.currentLens || target;
    var animating = false;
    var axis;
    for (axis in target) {
      if (Math.abs(current[axis] - target[axis]) > .28 && !reducedMotion) {
        current[axis] = mix(current[axis], target[axis], .32);
        animating = true;
      } else {
        current[axis] = target[axis];
      }
    }
    state.currentLens = current;

    var pitch = clamp(state.pitch + state.sensorPitch + state.hoverPitch, -32, 32);
    var roll = clamp(state.roll + state.sensorRoll + state.hoverRoll, -32, 32);
    var renderPitch = 9 + pitch * .72;
    var renderRoll = roll * .78 - 2;
    var scale = 1.015 + Math.max(Math.abs(renderPitch), Math.abs(renderRoll)) * .0045;
    transform(plane, 'rotateX(' + renderPitch + 'deg) rotateY(' + renderRoll + 'deg) scale(' + scale + ')');
    transform(element('target-dot'), 'translate(' + px(roll * .74) + ', ' + px(-pitch * .74) + ')');
    element('pitch').textContent = formatAngle(pitch);
    element('roll').textContent = formatAngle(roll);

    var first = layout.bar1;
    var second = layout.bar2;
    var amount = Number(thickness.value) / 100;
    var hueAmount = Number(hue.value) / 100;
    var color = tintAt(hueAmount);
    var trackColor = state.lit ? '#3eb66b' : '#a2adbf';
    var switchTrack = layout.switch;
    var switchGoal = state.lit ? 1 : 0;
    if (!reducedMotion && Math.abs(state.switchPosition - switchGoal) > .006) {
      state.switchPosition = mix(state.switchPosition, switchGoal, .25);
      animating = true;
    } else {
      state.switchPosition = switchGoal;
    }
    var tracks = [
      { x: first.x, y: first.y, width: first.width, height: first.height, color: '#a7b7ca', opacity: .51 },
      { x: first.x, y: first.y, width: first.width * amount, height: first.height, color: '#216ae8' },
      { x: second.x, y: second.y, width: second.width, height: second.height, stops: spectrum },
      { x: switchTrack.x, y: switchTrack.y, width: switchTrack.width, height: switchTrack.height, color: trackColor }
    ];
    var button = layout.add;
    var pulse = kick(state.pulseAt, now, 360);
    var addPulse = kick(state.addAt, now, 310);
    var lenses = [
      thumb(first, amount, layout.compact ? 70 : 101, layout.compact ? 34 : 43, '#216ae8'),
      thumb(second, hueAmount, layout.compact ? 53 : 72, layout.compact ? 41 : 49, color),
      layout.rail,
      { x: button.x, y: button.y, width: button.width, height: button.height, press: addPulse },
      {
        x: mix(switchTrack.x - 5, switchTrack.x + switchTrack.width * .42, state.switchPosition),
        y: switchTrack.y - 8, width: switchTrack.width * .65, height: switchTrack.height + 6, tint: trackColor
      }
    ];
    var activeWidth = current.width * (1 + pulse * .04);
    var activeHeight = current.height * (1 - pulse * .07);
    var glass = {
      x: current.x - activeWidth / 2, y: current.y - activeHeight / 2,
      width: activeWidth, height: activeHeight, radius: current.radius,
      tint: state.lit ? color : '#8898af', press: gesture && gesture.kind === 'lens' ? .23 : pulse
    };

    bubbles.forEach(function (bubble, index) {
      var spot = bubble.spot;
      var age = reducedMotion ? 1 : clamp((now - bubble.start) / 400, 0, 1);
      var pop = bubble.popAt ? clamp((now - bubble.popAt) / 170, 0, 1) : 0;
      var bubbleSize = bubble.size * (.45 + .55 * Math.sin(age * Math.PI / 2)) * (1 - pop * .96);
      var x = spot[0] * layout.w;
      var y = spot[1] * layout.h + (1 - age) * 14;
      if (age < 1 || bubble.popAt) animating = true;
      if (pop >= 1) return;
      lenses.push({ x: x - bubbleSize / 2, y: y - bubbleSize / 2, width: bubbleSize, height: bubbleSize, tint: bubble.tint, press: pop });
      position(bubble.node, x - 21, y - 21, 42, 42);
      bubble.node.style.zIndex = String(index + 2);
    });
    for (var i = bubbles.length - 1; i >= 0; i--) {
      if (bubbles[i].popAt && now - bubbles[i].popAt >= 170) removeBubble(i);
    }

    lenses.push(glass);
    position(specimen, glass.x, glass.y, glass.width, glass.height);
    specimen.style.borderRadius = px(current.radius);
    position(element('specimen-label'), glass.x - 20, glass.y + glass.height + 5, glass.width + 40);
    renderer.draw({
      width: layout.w, height: layout.h, paintScene: true,
      background: state.lit
        ? { top: '#d6dfe9', bottom: '#eff0f2', glow: 'rgba(255,252,246,0.63)', x: .43, y: .51 }
        : ['#cfd7e2', '#e4e9f1'],
      grid: { step: layout.grid, x: 0, y: 0, color: '#7789a2', opacity: .26 },
      tracks: tracks, lenses: lenses, pitch: renderPitch, roll: renderRoll,
      thickness: amount, light: state.lit ? .85 : .25, lit: state.lit
    });
    if (animating || pulse || addPulse) requestPaint();
  }

  function updateReadouts() {
    var hueAmount = Number(hue.value);
    element('hue-swatch').style.backgroundColor = tintAt(hueAmount / 100);
    element('hue-value').textContent = hueAmount + '%';
    element('thickness-value').textContent = thickness.value + '%';
    element('light-value').textContent = state.lit ? 'Вкл.' : 'Выкл.';
    light.setAttribute('aria-checked', state.lit);
    for (var i = 0; i < shapeButtons.length; i++) {
      var chosen = shapeButtons[i].getAttribute('data-shape') === state.shape;
      shapeButtons[i].setAttribute('aria-pressed', chosen);
      if (chosen) element('shape-value').textContent = shapeButtons[i].getAttribute('data-title');
    }
    requestPaint();
  }

  function updateMotion() {
    motion.setAttribute('aria-pressed', state.motion);
    element('motion-label').textContent = sensor ? 'Наклон' : touch ? 'Жесты' : 'Мышь';
    element('status').textContent = sensor && state.motion ? 'Наклон по датчику' : touch ? 'Управление жестами' : state.motion ? 'Управление мышью' : 'Наклон перетаскиванием';
    element('orbit-hint').textContent = sensor && state.motion ? 'Наклони телефон или потяни фон' : 'Потяни фон, чтобы наклонить сцену';
    if (touch && !sensor) {
      motion.setAttribute('disabled', '');
      motion.setAttribute('aria-pressed', 'true');
      motion.title = 'Угол меняется перетаскиванием';
    }
  }

  function haptic() {
    if (native && native.haptic) native.haptic();
  }

  function centerScene() {
    state.pitch = state.roll = state.sensorPitch = state.sensorRoll = state.hoverPitch = state.hoverRoll = 0;
    if (sensor && state.motion) native.calibrateTilt();
    requestPaint();
  }

  var bubbleSpots = [[.25, .75], [.79, .8], [.32, .48], [.82, .26], [.25, .87], [.78, .51]];

  function removeBubble(index) {
    bubbleLayer.removeChild(bubbles[index].node);
    bubbles.splice(index, 1);
  }

  function addBubble() {
    if (bubbles.length >= bubbleSpots.length) removeBubble(0);
    var spot;
    do {
      spot = bubbleSpots[nextBubble % bubbleSpots.length];
      nextBubble++;
    } while (bubbles.some(function (bubble) { return bubble.spot === spot; }));
    var node = document.createElement('button');
    node.type = 'button';
    node.className = 'clear-button bubble';
    node.setAttribute('aria-label', 'Лопнуть пузырёк');
    position(node, spot[0] * layout.w - 21, spot[1] * layout.h - 7, 42, 42);
    var bubble = { node: node, spot: spot, size: 24 + nextBubble * 7 % 18, start: Date.now(), tint: tintAt(Number(hue.value) / 100) };
    node.addEventListener('click', function () {
      if (document.activeElement === node) add.focus();
      if (reducedMotion) removeBubble(bubbles.indexOf(bubble));
      else bubble.popAt = Date.now();
      haptic();
      requestPaint();
    });
    bubbleLayer.appendChild(node);
    bubbles.push(bubble);
    state.addAt = Date.now();
    haptic();
    requestPaint();
  }

  // Invert the perspective projection using the screen coordinates of the four plane corners.
  function toPlane(x, y) {
    var a = origins[0].getBoundingClientRect();
    var b = origins[1].getBoundingClientRect();
    var c = origins[2].getBoundingClientRect();
    var d = origins[3].getBoundingClientRect();
    var dx1 = b.left - c.left;
    var dy1 = b.top - c.top;
    var dx2 = d.left - c.left;
    var dy2 = d.top - c.top;
    var sx = a.left - b.left + c.left - d.left;
    var sy = a.top - b.top + c.top - d.top;
    var determinant = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(determinant) < .001) return { x: x - a.left, y: y - a.top };
    var g = (sx * dy2 - dx2 * sy) / determinant;
    var h = (dx1 * sy - sx * dy1) / determinant;
    var p = b.left - a.left + g * (b.left - x);
    var q = d.left - a.left + h * (d.left - x);
    var r = b.top - a.top + g * (b.top - y);
    var s = d.top - a.top + h * (d.top - y);
    var det = p * s - q * r;
    return { x: ((x - a.left) * s - q * (y - a.top)) / det * layout.w, y: (p * (y - a.top) - r * (x - a.left)) / det * layout.h };
  }

  function moveGesture(point) {
    var dx = point.clientX - gesture.x;
    var dy = point.clientY - gesture.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) gesture.moved = true;
    if (gesture.kind === 'orbit') {
      state.pitch = clamp(gesture.pitch - dy * .14, -30, 30);
      state.roll = clamp(gesture.roll + dx * .14, -30, 30);
    } else {
      var location = toPlane(point.clientX, point.clientY);
      if (gesture.kind === 'lens') {
        state.lensX = (location.x + gesture.offsetX) / layout.w;
        state.lensY = (location.y + gesture.offsetY) / layout.h;
      } else {
        var range = gesture.kind === 'thickness' ? thickness : hue;
        var bar = gesture.kind === 'thickness' ? layout.bar1 : layout.bar2;
        range.value = Math.round(clamp((location.x - bar.x) / bar.width, 0, 1) * 100);
        updateReadouts();
      }
    }
    requestPaint();
  }

  function beginGesture(kind, point, id) {
    var location = kind === 'lens' ? toPlane(point.clientX, point.clientY) : null;
    gesture = { kind: kind, id: id, x: point.clientX, y: point.clientY, pitch: state.pitch, roll: state.roll };
    if (kind === 'lens') {
      gesture.offsetX = state.currentLens.x - location.x;
      gesture.offsetY = state.currentLens.y - location.y;
    }
    viewport.classList.add('is-dragging');
    moveGesture(point);
  }

  function endGesture(cancelled) {
    if (gesture.kind === 'lens' && !gesture.moved && !cancelled) {
      state.pulseAt = Date.now();
      haptic();
    }
    gesture = null;
    viewport.classList.remove('is-dragging');
    requestPaint();
  }

  function track(node, kind) {
    if (window.PointerEvent) {
      node.addEventListener('pointerdown', function (event) {
        if (gesture || event.button !== 0) return;
        event.preventDefault();
        if (event.pointerType === 'mouse') node.focus();
        if (node.setPointerCapture) node.setPointerCapture(event.pointerId);
        beginGesture(kind, event, event.pointerId);
      });
      return;
    }
    node.addEventListener('touchstart', function (event) {
      if (gesture) return;
      event.preventDefault();
      var point = event.changedTouches[0];
      beginGesture(kind, point, point.identifier);
    });
    node.addEventListener('mousedown', function (event) {
      if (gesture || event.button !== 0 || Date.now() < suppressMouseUntil) return;
      event.preventDefault();
      node.focus();
      beginGesture(kind, event, 'mouse');
    });
  }

  function touchUpdate(event, ending, cancelled) {
    if (!gesture) return;
    for (var i = 0; i < event.changedTouches.length; i++) {
      var point = event.changedTouches[i];
      if (gesture.id !== point.identifier) continue;
      event.preventDefault();
      if (ending) {
        suppressMouseUntil = Date.now() + 450;
        endGesture(cancelled);
      } else moveGesture(point);
      return;
    }
  }

  track(orbit, 'orbit');
  track(specimen, 'lens');
  track(thickness, 'thickness');
  track(hue, 'hue');
  if (window.PointerEvent) {
    document.addEventListener('pointermove', function (event) {
      if (gesture && gesture.id === event.pointerId) moveGesture(event);
    });
    document.addEventListener('pointerup', function (event) {
      if (gesture && gesture.id === event.pointerId) endGesture(false);
    });
    document.addEventListener('pointercancel', function (event) {
      if (gesture && gesture.id === event.pointerId) endGesture(true);
    });
  } else {
    document.addEventListener('touchmove', function (event) { touchUpdate(event, false, false); }, { passive: false });
    document.addEventListener('touchend', function (event) { touchUpdate(event, true, false); });
    document.addEventListener('touchcancel', function (event) { touchUpdate(event, true, true); });
    document.addEventListener('mousemove', function (event) {
      if (gesture && gesture.id === 'mouse') moveGesture(event);
    });
    document.addEventListener('mouseup', function () {
      if (gesture && gesture.id === 'mouse') endGesture(false);
    });
  }
  window.addEventListener('blur', function () { if (gesture) endGesture(true); });

  if (!touch && !reducedMotion) {
    viewport.addEventListener('mousemove', function (event) {
      if (gesture || !state.motion) return;
      var bounds = viewport.getBoundingClientRect();
      state.hoverPitch = -(event.clientY - bounds.top - bounds.height / 2) / bounds.height * 6;
      state.hoverRoll = (event.clientX - bounds.left - bounds.width / 2) / bounds.width * 6;
      requestPaint();
    });
    viewport.addEventListener('mouseleave', function () {
      state.hoverPitch = state.hoverRoll = 0;
      requestPaint();
    });
  }

  function arrow(event) {
    return { x: (event.keyCode === 39 ? 1 : 0) - (event.keyCode === 37 ? 1 : 0), y: (event.keyCode === 40 ? 1 : 0) - (event.keyCode === 38 ? 1 : 0) };
  }

  orbit.addEventListener('keydown', function (event) {
    var direction = arrow(event);
    if (!direction.x && !direction.y) return;
    event.preventDefault();
    state.pitch = clamp(state.pitch - direction.y * 3, -30, 30);
    state.roll = clamp(state.roll + direction.x * 3, -30, 30);
    requestPaint();
  });
  specimen.addEventListener('keydown', function (event) {
    var direction = arrow(event);
    if (!direction.x && !direction.y) return;
    event.preventDefault();
    var current = lensTarget();
    state.lensX = (current.x + direction.x * 12) / layout.w;
    state.lensY = (current.y + direction.y * 12) / layout.h;
    requestPaint();
  });
  specimen.addEventListener('click', function (event) {
    if (event.detail !== 0) return;
    state.pulseAt = Date.now();
    haptic();
    requestPaint();
  });

  [thickness, hue].forEach(function (range) {
    var label = element(range.id + '-label');
    range.addEventListener('input', updateReadouts);
    range.addEventListener('change', updateReadouts);
    range.addEventListener('focus', function () { label.classList.add('is-focused'); });
    range.addEventListener('blur', function () { label.classList.remove('is-focused'); });
  });
  for (var i = 0; i < shapeButtons.length; i++) {
    shapeButtons[i].addEventListener('click', function () {
      state.shape = this.getAttribute('data-shape');
      haptic();
      updateReadouts();
    });
  }
  light.addEventListener('click', function () {
    state.lit = !state.lit;
    haptic();
    updateReadouts();
  });
  add.addEventListener('click', addBubble);
  motion.addEventListener('click', function () {
    state.motion = !state.motion;
    state.sensorPitch = state.sensorRoll = state.hoverPitch = state.hoverRoll = 0;
    if (sensor && native.setTiltEnabled) native.setTiltEnabled(state.motion);
    else if (sensor && state.motion) native.calibrateTilt();
    updateMotion();
    requestPaint();
  });
  element('center').addEventListener('click', function () { centerScene(); haptic(); });
  element('reset').addEventListener('click', function () {
    state.shape = 'capsule';
    state.lit = true;
    state.lensX = state.lensY = null;
    state.pulseAt = state.addAt = nextBubble = 0;
    thickness.value = 66;
    hue.value = 37;
    while (bubbles.length) removeBubble(bubbles.length - 1);
    centerScene();
    updateReadouts();
  });

  window.swaglassTilt = function (pitch, roll) {
    if (!sensor || !state.motion || gesture && gesture.kind === 'lens' || !isFinite(pitch) || !isFinite(roll)) return;
    if (Math.abs(pitch - state.sensorPitch) < .3 && Math.abs(roll - state.sensorRoll) < .3) return;
    state.sensorPitch = pitch;
    state.sensorRoll = roll;
    requestPaint();
  };

  window.addEventListener('resize', sizeScene);
  sizeScene();
  updateMotion();
  updateReadouts();
}());
