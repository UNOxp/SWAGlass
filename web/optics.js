(function () {
    'use strict';

    var precision = [
        '#ifdef GL_FRAGMENT_PRECISION_HIGH',
        'precision highp float;',
        '#else',
        'precision mediump float;',
        '#endif'
    ].join('\n');

    var vertexSource = [
        precision,
        'attribute vec2 a_corner;',
        'uniform vec2 u_screen;',
        'uniform vec4 u_area;',
        'varying vec2 v_pixel;',
        'void main() {',
        '    v_pixel = u_area.xy + a_corner * u_area.zw;',
        '    vec2 clip = v_pixel / u_screen * 2.0 - 1.0;',
        '    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);',
        '}'
    ].join('\n');

    var fragmentSource = [
        precision,
        'uniform sampler2D u_scene;',
        'uniform vec2 u_screen;',
        'uniform vec4 u_lens;',
        'uniform vec4 u_material;',
        'uniform vec4 u_tint;',
        'uniform vec2 u_view;',
        'uniform float u_strength;',
        'uniform int u_paint;',
        'varying vec2 v_pixel;',

        'vec3 scene(vec2 point) {',
        '    return texture2D(u_scene, point / u_screen).rgb;',
        '}',

        'float distanceToEdge(vec2 point, vec2 halfSize, float roundness) {',
        '    vec2 q = abs(point) - halfSize + roundness;',
        '    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - roundness;',
        '}',

        'vec2 edgeNormal(vec2 point, vec2 halfSize, float roundness) {',
        '    vec2 q = abs(point) - halfSize + roundness;',
        '    vec2 outside = max(q, 0.0);',
        '    vec2 direction = step(vec2(0.0), point) * 2.0 - 1.0;',
        '    float size = length(outside);',
        '    if (size > 0.01) {',
        '        return outside / size * direction;',
        '    }',
        '    return q.x > q.y ? vec2(direction.x, 0.0) : vec2(0.0, direction.y);',
        '}',

        'void main() {',
        '    if (u_paint == 1) {',
        '        gl_FragColor = vec4(scene(v_pixel), 1.0);',
        '        return;',
        '    }',

        '    vec2 center = u_lens.xy + u_lens.zw * 0.5;',
        '    vec2 halfSize = u_lens.zw * 0.5;',
        '    vec2 point = v_pixel - center;',
        '    float radius = u_material.x;',
        '    float thickness = u_material.y;',
        '    float press = u_material.z;',
        '    float light = u_material.w;',
        '    vec2 lightDirection = normalize(vec2(-0.64, -0.85) + u_view * 0.6 + vec2(light * 0.64, 0.0));',
        '    float edge = distanceToEdge(point, halfSize, radius);',
        '    float lift = (1.0 - press * 0.64) * (0.77 + thickness * 0.48);',
        '    float shadowScale = clamp(min(halfSize.x, halfSize.y) / 30.0, 0.57, 1.65);',
        '    vec2 shadowOffset = -lightDirection * vec2(11.0, 16.0) * lift * shadowScale;',
        '    float side = distanceToEdge(point - shadowOffset, halfSize, radius);',
        '    float ambient = distanceToEdge(point - shadowOffset * 0.55, halfSize, radius);',
        '    float penumbra = (7.5 + 7.5 * lift) * shadowScale;',
        '    float shadow = exp(-pow(max(side, 0.0) / penumbra, 1.65)) * (0.11 + u_strength * 0.06);',
        '    shadow += exp(-pow(max(ambient, 0.0) / (3.0 + shadowScale * 3.1), 1.85)) * 0.08;',
        '    vec3 shade = vec3(0.24, 0.30, 0.39);',
        '    if (edge > 0.8) {',
        '        gl_FragColor = vec4(shade, shadow);',
        '        return;',
        '    }',

        '    vec2 normal = edgeNormal(point, halfSize, radius);',
        '    float depth = max(-edge, 0.0);',
        '    float bevel = clamp(min(halfSize.x, halfSize.y) * (0.31 + thickness * 0.36), 3.0, 25.0);',
        '    float curve = 1.0 - smoothstep(0.0, bevel, depth);',
        '    float facing = dot(normal, lightDirection);',
        '    float zoom = 0.034 + thickness * 0.14;',
        '    vec2 shift = u_view * (2.0 + thickness * 6.0) * shadowScale;',
        '    vec2 refraction = v_pixel - point * zoom - normal * curve * curve * (3.0 + thickness * 12.0) + shift;',
        '    vec2 spectrum = normal * curve * (0.32 + thickness * 1.55);',
        '    vec3 glass = vec3(scene(refraction - spectrum).r, scene(refraction).g, scene(refraction + spectrum).b);',
        '    vec3 outside = scene(v_pixel + normal * 1.5 + shift * 0.34);',
        '    float saturation = max(max(outside.r, outside.g), outside.b) - min(min(outside.r, outside.g), outside.b);',
        '    glass = mix(glass, outside, curve * curve * clamp(saturation * 0.72, 0.0, 0.52));',
        '    glass = mix(glass, u_tint.rgb, u_tint.a * (0.012 + 0.14 * curve * curve));',

        '    vec2 plane = point / max(halfSize, 1.0);',
        '    float upperLight = (plane.y + 0.52 + u_view.y * 0.20) * 3.3;',
        '    float sweep = exp(-(upperLight * upperLight + (plane.x - u_view.x * 0.35) * (plane.x - u_view.x * 0.35) * 1.50));',
        '    glass = mix(glass, vec3(0.96, 0.985, 1.0), (0.045 + sweep * 0.14) * u_strength);',
        '    float darkSide = 1.0 - smoothstep(-1.0, -0.18, facing);',
        '    glass = mix(glass, vec3(0.23, 0.32, 0.43), curve * curve * (0.05 + 0.16 * darkSide));',

        '    float outerRim = exp(-abs(depth - 1.08) * 1.1);',
        '    float innerRim = exp(-abs(depth - (2.9 + thickness * 1.35)) * 0.72);',
        '    float glint = smoothstep(-0.36, 0.92, facing);',
        '    float reflection = smoothstep(0.08, 0.98, dot(normal, -lightDirection));',
        '    glass = mix(glass, vec3(0.27, 0.34, 0.43), outerRim * (0.10 + reflection * 0.17));',
        '    glass = mix(glass, vec3(1.0, 1.0, 1.0), (outerRim * (0.21 + glint * 0.60) + innerRim * (0.17 + reflection * 0.26)) * u_strength);',
        '    glass = mix(glass, u_tint.rgb, u_tint.a * saturation * innerRim * 0.42);',

        '    float surface = 1.0 - smoothstep(-0.6, 0.8, edge);',
        '    float alpha = surface + shadow * (1.0 - surface);',
        '    vec3 color = (glass * surface + shade * shadow * (1.0 - surface)) / max(alpha, 0.001);',
        '    gl_FragColor = vec4(color, alpha);',
        '}'
    ].join('\n');

    function limit(value, low, high) {
        return Math.max(low, Math.min(high, value));
    }

    function radiusOf(box) {
        var maximum = Math.max(0, Math.min(box.width, box.height) / 2);
        return box.radius == null ? maximum : limit(box.radius, 0, maximum);
    }

    function roundedRect(context, x, y, width, height, radius) {
        radius = Math.max(0, Math.min(radius, width / 2, height / 2));
        if (!radius) {
            context.beginPath();
            context.rect(x, y, width, height);
            return;
        }
        context.beginPath();
        context.moveTo(x + radius, y);
        context.arcTo(x + width, y, x + width, y + height, radius);
        context.arcTo(x + width, y + height, x, y + height, radius);
        context.arcTo(x, y + height, x, y, radius);
        context.arcTo(x, y, x + width, y, radius);
        context.closePath();
    }

    function compile(gl, type, source) {
        var shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            var message = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error(message);
        }
        return shader;
    }

    function configure(gl) {
        var vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
        var fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
        var program = gl.createProgram();
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        gl.deleteShader(vertex);
        gl.deleteShader(fragment);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program));
        }

        gl.useProgram(program);
        var position = gl.getAttribLocation(program, 'a_corner');
        var buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

        var texture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        var names = ['screen', 'area', 'lens', 'material', 'tint', 'view', 'strength', 'paint'];
        var uniforms = {};
        for (var index = 0; index < names.length; index += 1) {
            uniforms[names[index]] = gl.getUniformLocation(program, 'u_' + names[index]);
        }
        return uniforms;
    }

    function GlassOptics(canvas) {
        this.canvas = canvas;
        this.texture = document.createElement('canvas');
        this.textureContext = this.texture.getContext('2d');
        this.colors = Object.create(null);
        this.sceneKey = '';
        this.gpu = null;
        this.context = null;

        var gl;
        try {
            var options = {alpha: true, antialias: false, depth: false, stencil: false};
            gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
            if (gl) {
                this.uniforms = configure(gl);
                this.gpu = gl;
                var renderer = this;
                canvas.addEventListener('webglcontextlost', function (event) {
                    event.preventDefault();
                });
                canvas.addEventListener('webglcontextrestored', function () {
                    renderer.uniforms = configure(gl);
                    renderer.sceneKey = '';
                    if (renderer.lastFrame) {
                        renderer.draw(renderer.lastFrame);
                    }
                });
            }
        } catch (error) {
            if (gl) {
                var replacement = canvas.cloneNode(false);
                if (canvas.parentNode) {
                    canvas.parentNode.replaceChild(replacement, canvas);
                }
                this.canvas = replacement;
            }
        }
        if (!this.gpu) {
            this.context = this.canvas.getContext('2d');
        }
    }

    GlassOptics.prototype.paintTexture = function (frame, width, height, pixelsWide, pixelsHigh) {
        var context = this.textureContext;
        if (this.texture.width !== pixelsWide || this.texture.height !== pixelsHigh) {
            this.texture.width = pixelsWide;
            this.texture.height = pixelsHigh;
        }
        context.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
        context.globalAlpha = 1;
        var background = frame.background || ['#eef1f5', '#dce2e9'];
        if (typeof background === 'string') {
            context.fillStyle = background;
        } else {
            var gradient = context.createLinearGradient(0, 0, width * 0.24, height);
            gradient.addColorStop(0, background[0] || background.top || '#eef1f5');
            gradient.addColorStop(1, background[1] || background.bottom || '#dce2e9');
            context.fillStyle = gradient;
        }
        context.fillRect(0, 0, width, height);

        if (background.glow) {
            var centerX = width * (background.x == null ? 0.38 : background.x);
            var centerY = height * (background.y == null ? 0.40 : background.y);
            var glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.max(width, height) * 0.66);
            glow.addColorStop(0, background.glow);
            glow.addColorStop(1, 'rgba(255,255,255,0)');
            context.fillStyle = glow;
            context.fillRect(0, 0, width, height);
        }

        var grid = frame.grid;
        if (grid && grid.step >= 5) {
            var step = grid.step;
            var x = ((grid.x || 0) % step + step) % step;
            var y = ((grid.y || 0) % step + step) % step;
            context.globalAlpha = grid.opacity == null ? 0.20 : grid.opacity;
            context.strokeStyle = grid.color || '#76849b';
            context.lineWidth = grid.lineWidth || 1;
            context.beginPath();
            for (; x < width; x += step) {
                context.moveTo(x + 0.5, 0);
                context.lineTo(x + 0.5, height);
            }
            for (; y < height; y += step) {
                context.moveTo(0, y + 0.5);
                context.lineTo(width, y + 0.5);
            }
            context.stroke();
        }

        var tracks = frame.tracks || [];
        for (var index = 0; index < tracks.length; index += 1) {
            var track = tracks[index];
            if (track.width <= 0 || track.height <= 0) {
                continue;
            }
            var fill = track.color || '#2688ef';
            if (track.stops && track.stops.length) {
                fill = context.createLinearGradient(track.x, 0, track.x + track.width, 0);
                for (var stop = 0; stop < track.stops.length; stop += 1) {
                    fill.addColorStop(track.stops[stop][0], track.stops[stop][1]);
                }
            }
            context.globalAlpha = track.opacity == null ? 1 : track.opacity;
            context.fillStyle = fill;
            roundedRect(context, track.x, track.y, track.width, track.height, radiusOf(track));
            context.fill();
        }
        context.globalAlpha = 1;
    };

    GlassOptics.prototype.color = function (value) {
        if (!value) {
            return [0, 0, 0, 0];
        }
        if (!this.colors[value]) {
            var context = this.textureContext;
            context.save();
            context.fillStyle = '#000000';
            context.fillStyle = value;
            var match = context.fillStyle.match(/^#([\da-f]{6})$/i);
            var rgb = match ? null : context.fillStyle.match(/[\d.]+/g);
            context.restore();
            var color = match ? parseInt(match[1], 16) : 0;
            this.colors[value] = match ? [
                (color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, 1
            ] : rgb ? [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 1] : [0, 0, 0, 0];
        }
        return this.colors[value];
    };

    GlassOptics.prototype.drawGpu = function (frame, width, height, viewX, viewY, thickness, strength, light) {
        var gl = this.gpu;
        var uniform = this.uniforms;
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(uniform.screen, width, height);
        if (frame.paintScene) {
            gl.uniform1i(uniform.paint, 1);
            gl.uniform4f(uniform.area, 0, 0, width, height);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        gl.uniform1i(uniform.paint, 0);
        gl.uniform1f(uniform.strength, strength);
        gl.uniform2f(uniform.view, viewX, viewY);
        var lenses = frame.lenses || [];
        for (var index = 0; index < lenses.length; index += 1) {
            var lens = lenses[index];
            if (lens.width <= 0 || lens.height <= 0) {
                continue;
            }
            var material = lens.thickness == null ? thickness : limit(lens.thickness, 0, 1);
            var pad = 64;
            gl.uniform4f(uniform.area, lens.x - pad, lens.y - pad, lens.width + pad * 2, lens.height + pad * 2);
            gl.uniform4f(uniform.lens, lens.x, lens.y, lens.width, lens.height);
            gl.uniform4f(uniform.material, radiusOf(lens), material, limit(lens.press || 0, 0, 1), light);
            gl.uniform4fv(uniform.tint, this.color(lens.tint));
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    };

    GlassOptics.prototype.drawFlat = function (frame, width, height, viewX, viewY, thickness, strength, light) {
        var context = this.context;
        var scaleX = this.canvas.width / width;
        var scaleY = this.canvas.height / height;
        context.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        context.clearRect(0, 0, width, height);
        if (frame.paintScene) {
            context.drawImage(this.texture, 0, 0, width, height);
        }

        var lenses = frame.lenses || [];
        for (var index = 0; index < lenses.length; index += 1) {
            var lens = lenses[index];
            var x = lens.x;
            var y = lens.y;
            var w = lens.width;
            var h = lens.height;
            if (w <= 0 || h <= 0) {
                continue;
            }
            var radius = radiusOf(lens);
            var material = lens.thickness == null ? thickness : limit(lens.thickness, 0, 1);
            var press = limit(lens.press || 0, 0, 1);
            var lift = (1 - press * 0.64) * (0.77 + material * 0.48);
            var depth = limit(Math.min(w, h) / 60, 0.57, 1.65);
            var centerX = x + w / 2;
            var centerY = y + h / 2;

            context.save();
            context.shadowColor = 'rgba(53,69,92,0.26)';
            context.shadowBlur = (9 + 9 * lift) * depth * scaleY;
            context.shadowOffsetX = (10 - viewX * 10 - light * 7) * lift * scaleX;
            context.shadowOffsetY = (12 - viewY * 7) * lift * scaleY;
            context.fillStyle = '#dbe1ea';
            roundedRect(context, x, y, w, h, radius);
            context.fill();
            context.restore();

            context.save();
            roundedRect(context, x, y, w, h, radius);
            context.clip();
            context.drawImage(this.texture, 0, 0, width, height);
            var magnification = 1.06 + material * 0.16;
            var shiftX = viewX * (2 + material * 6);
            var shiftY = viewY * (2 + material * 6);
            context.drawImage(this.texture, centerX * (1 - magnification) - shiftX, centerY * (1 - magnification) - shiftY, width * magnification, height * magnification);
            var gloss = context.createLinearGradient(x, y, x + w * (0.30 + viewX * 0.12), y + h);
            gloss.addColorStop(0, 'rgba(255,255,255,' + 0.24 * strength + ')');
            gloss.addColorStop(0.40, 'rgba(255,255,255,0.04)');
            gloss.addColorStop(0.76, 'rgba(103,125,155,0.06)');
            gloss.addColorStop(1, 'rgba(88,111,143,0.22)');
            context.fillStyle = gloss;
            context.fillRect(x, y, w, h);

            var rim = context.createLinearGradient(x + w * light * 0.18, y, x + w * (0.55 + viewX * 0.25), y + h);
            rim.addColorStop(0, 'rgba(255,255,255,0.97)');
            rim.addColorStop(0.31, 'rgba(255,255,255,0.64)');
            rim.addColorStop(0.63, 'rgba(90,107,130,0.33)');
            rim.addColorStop(1, 'rgba(255,255,255,0.85)');
            context.strokeStyle = rim;
            context.lineWidth = 1.9 + material * 1.5;
            roundedRect(context, x + 1, y + 1, w - 2, h - 2, radius - 1);
            context.stroke();
            if (lens.tint) {
                context.globalAlpha = 0.30;
                context.strokeStyle = lens.tint;
                context.lineWidth = 0.8;
                roundedRect(context, x + 0.8, y + 0.8, w - 1.6, h - 1.6, radius - 0.8);
                context.stroke();
            }
            context.restore();
        }
    };

    GlassOptics.prototype.draw = function (frame) {
        this.lastFrame = frame;
        var width = frame.width;
        var height = frame.height;
        if (!width || !height || (!this.gpu && !this.context)) {
            return;
        }
        if (this.gpu && this.gpu.isContextLost()) {
            return;
        }
        var scale = Math.min(window.devicePixelRatio || 1, this.gpu ? 1.8 : 1.35, 2100 / Math.max(width, height));
        var pixelsWide = Math.max(1, Math.round(width * scale));
        var pixelsHigh = Math.max(1, Math.round(height * scale));
        if (this.canvas.width !== pixelsWide || this.canvas.height !== pixelsHigh) {
            this.canvas.width = pixelsWide;
            this.canvas.height = pixelsHigh;
        }
        var key = JSON.stringify([width, height, pixelsWide, pixelsHigh, frame.background, frame.grid, frame.tracks]);
        if (key !== this.sceneKey) {
            this.sceneKey = key;
            this.paintTexture(frame, width, height, pixelsWide, pixelsHigh);
            if (this.gpu) {
                var gl = this.gpu;
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.texture);
            }
        }
        var viewX = limit((frame.roll || 0) / 30, -1, 1);
        var viewY = limit((frame.pitch || 0) / 30, -1, 1);
        var thickness = frame.thickness == null ? 0.55 : limit(frame.thickness, 0, 1);
        var light = frame.light == null ? 0.50 : limit(frame.light, 0, 1);
        var strength = frame.lit === false ? 0.42 : 0.86 + light * 0.28;
        if (this.gpu) {
            this.drawGpu(frame, width, height, viewX, viewY, thickness, strength, light);
        } else {
            this.drawFlat(frame, width, height, viewX, viewY, thickness, strength, light);
        }
    };

    window.GlassOptics = GlassOptics;
}());
