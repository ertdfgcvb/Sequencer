// Returns an array of strings parsed from two filenames like
// first : DSC00998.jpg
// last  : DSC01112.jpg
// by extracting the base name, the number (with or without leading zeros),
// the extension, etc.
// An optional step parameter can be passed; it defaults to 1.
// Returns an empty array and a warning in the console
// if the parsing wasn't successful.
function parse(first, last, every=1) {

	// The output array to populate
	const out = [];

	if (!(every > 0)) {
		warn("step must be greater than 0.");
		return out
	}

	const a = last_number(first);
	if (a === "") {
		warn("the first filename doesn’t contain a number.");
		return out
	}

	const b = last_number(last);
	if (b === "") {
		warn("the last filename doesn’t contain a number.");
		return out
	}

	const before = basename_before(first, a);
	const after = basename_after(first, a);

	if (before !== basename_before(last, b) || after !== basename_after(last, b)) {
		warn("the base-names of '" + first + "' and '" + last + "' don’t match.");
		return out
	}

	// A single '0' is not padding
	const has_leading_zeroes = (a.length > 1 && a[0] == '0') || (b.length > 1 && b[0] == '0');
	if (has_leading_zeroes && a.length != b.length) {
		warn("wrong number of leading zeros.");
		return out
	}

	const num_a = parseInt(a);
	const num_b = parseInt(b);

	// from > to plays the sequence in reverse
	const dir = num_a <= num_b ? 1 : -1;
	for (let i=num_a; (num_b - i) * dir >= 0; i+=every*dir) {
		// Add leading zeroes, in case
		const n = has_leading_zeroes ? (i + "").padStart(a.length, "0") : i;
		out.push(before + n + after);
	}

	return out
}

// Returns the part of a string before the last found number
// Returns an empty string if no number is present
// basename_before('folder32/98.jpg') "folder32/"
// basename_before('abc.jpg') ""
function basename_before(filename, lastNum){
	if (lastNum === "") return ""
	//const r = new RegExp(`.+?(?=${lastNum})`, "g")
	const m = filename.match(new RegExp(`.*(?=${lastNum})`));
	if (m === null) return ""
	return m.join("")
}

// Returns the part of a string after the last found number
// Returns the string if no number is present
// This allows to reconstruct a valid filename width:
// basename_before() + last_number() + basename_after()
// even if non number is present.
// basename_after('folder32/98.jpg') ".jpg"
// basename_after('abc.jpg') "abc.jpg"
function basename_after(filename, lastNum){
	const m = filename.match(new RegExp(`[^${lastNum}]+$`));
	if (m === null) return ""
	return m[0]
}

// Returns the last positive number in a string (with leading zeros)
// Returns an empty string if no number is present
// last_number('folder32/98.jpg') "98"
// last_number('abc.jpg') ""
function last_number(filename) {
	const m = filename.match(/\d+(?!.*\d)/g);
	if (m === null) return ""
	return m[0]
}

function warn(msg) {
	console.warn("Can’t parse the file sequence correctly, returning [].\nReason: " + msg);
}

/**
 * Sequencer - A fast(?) fullscreen image-sequence player.
 * See README or visit github (link below) for details.
 * @copyright 2012-21
 * @version 3.1.0
 * @author Andreas Gysin
 *         https://ertdfgcvb.xyz
 *         https://github.com/ertdfgcvb/Sequencer
 */

const instances = [];

const defaults = {
	canvas           : null,
	list             : [],
	from             : '',
	to               : '',
	step             : 1,       // increment: to load only even images use 2, etc
	scaleMode        : 'cover', // as in CSS3, can be: auto, cover, contain
	direction        : 'x',     // mouse direction, can be x, -x, y, -y, applies only if playMode is 'drag' or 'hover'
	playMode         : 'drag',  // none, drag, hover, auto    TODO: remove auto, add loop, pong, once
	loop             : 'loop',  // loop, pong or none         TODO: remove
	interval         : 0,       // interval in milliseconds between each frame, applies only if playMode is 'auto'
	autoLoad         : 'all',   // all, first, none: triggers the loading of the queue immediatly, can be disabled to be triggered in a different moment
	fitFirstImage    : false,   // resizes the canvas to the size of the first loaded image in the sequence
	showLoadedImages : false,   // don't display images while loading
	pixelsPerFrame   : 10,
	hiDPI            : true,    // use hiDPI canvas
	smoothing        : true,    // sets the context imageSmoothingEnabled flag
	area             : null,    // {x, y, w, h} in image pixels: limits hover (and drag start) to this rect
	showArea         : false,   // draws the area on top of the image (debug)
};

function make(cfg) {
	const c = {...defaults, ...cfg};
	if (c.from == '' && c.to == '' && c.list.length == 0) {
		console.error("Missing filenames.");
		return false
	}
	const s = new S(c);
	instances.push(s);
	return s
}

class S{

	constructor(config) {
		this.config = config;

		// create a default canvas in case none is added:
		if (this.config.canvas === null) {
			const c = document.createElement('canvas');
			document.body.appendChild(c);
			this.config.canvas = c;
			this.config.fitFirstImage = true;
			this.ownCanvas = true;
		}

		this.pointer = {x:0, y:0, down:false};
		this.current = -1;
		this.images = [];
		this.directionSign = /-/.test(this.config.direction) ? -1 : 1;
		this.axis = /y/.test(this.config.direction) ? 'y' : 'x';
		this.lastLoaded = -1;
		this.pongSign = 1;
		this.loaders = [];
		this.listeners = [];
		this.raf = 0;
		this.destroyed = false;
		this.ctx = this.config.canvas.getContext('2d');
		// Restored by destroy(), so a new sequencer can reuse the canvas
		const c = this.ctx.canvas;
		this.canvasState = {
			width       : c.width,
			height      : c.height,
			styleWidth  : c.style.width,
			styleHeight : c.style.height,
			touchAction : c.style.touchAction
		};
		// Take the provided list or build one with 'from' and 'to'
		this.list = this.config.list.length > 0 ?
					[...this.config.list] :
					parse(this.config.from, this.config.to, this.config.step);

		this.size(this.ctx.canvas.width, this.ctx.canvas.height);

		if (this.config.autoLoad == 'first') {
			this.loaders.push(new Preloader(this.images, this.list, 0, 1, imageLoad.bind(null, this)));
		} else if (this.config.autoLoad == 'all') {
			this.load();
		}
	}

	load() {
		this.load = function() {
			console.log("load() can be called only once.");
		};

		this.loaders.push(new Preloader(this.images, this.list, this.images.length, this.list.length, imageLoad.bind(null, this), queueComplete.bind(null, this)));
	}

	run() {
		const c = this.ctx.canvas;
		if (this.config.playMode === 'hover') {
			c.style.touchAction = 'none'; // no scroll while scrubbing on touch
			this.listen(c, 'pointermove', absoluteMove.bind(null, this));
		} else if (this.config.playMode === 'drag') {
			c.style.touchAction = 'none';
			this.listen(c, 'pointermove', relativeMove.bind(null, this));
			this.listen(c, 'pointerdown', pointerDown.bind(null, this));
			this.listen(c, 'pointerup', pointerUp.bind(null, this));
			this.listen(c, 'pointercancel', pointerUp.bind(null, this));
		} else if (this.config.playMode === 'auto') {
			let pt = 0;
			const loop = t => {
				const dt = t - pt;
				if (dt >= this.config.interval) {
					this.nextImage();
					// Keep the remainder to avoid drift
					pt = this.config.interval > 0 ? t - dt % this.config.interval : t;
				}
				this.raf = requestAnimationFrame(loop);
			};
			this.raf = requestAnimationFrame(loop);
		}
	}

	listen(el, type, fn) {
		el.addEventListener(type, fn);
		this.listeners.push([el, type, fn]);
	}

	destroy() {
		this.destroyed = true;
		for (const l of this.loaders) l.cancel();
		cancelAnimationFrame(this.raf);
		for (const [el, type, fn] of this.listeners) el.removeEventListener(type, fn);
		this.listeners = [];
		const c = this.ctx.canvas;
		if (this.ownCanvas) {
			c.remove();
		} else {
			const st = this.canvasState;
			c.width = st.width;
			c.height = st.height;
			c.style.width = st.styleWidth;
			c.style.height = st.styleHeight;
			c.style.touchAction = st.touchAction;
		}
		const i = instances.indexOf(this);
		if (i != -1) instances.splice(i, 1);
	}

	nextImage(loop) {
		if (!loop) loop = this.config.loop;
		if(loop === 'pong') {
			this.current += this.pongSign;
			if (this.current >= this.images.length-1) { //this.current could ev. change by other playmodes, so extra-checks are necessary
				this.pongSign = -1;
				this.current = this.images.length-1;
			} else if (this.current <= 0) {
				this.pongSign = 1;
				this.current = 0;
			}
			this.drawImage(this.current);
		} else if (loop === 'none') {
			if (this.current >= this.images.length - 1) return
			this.drawImage(++this.current);
		} else {
			this.current = (this.current + 1) % this.images.length;
			this.drawImage(this.current);
		}
	}

	drawImage(id) {
		if (id === undefined) id = this.current;
		if (!(id >= 0 && id < this.images.length)) return // also catches NaN
		const img = this.images[id];
		// Skip images still loading or broken (drawImage throws on broken ones)
		if (!isReady(img)) return
		const d = dims(img);
		const r = this.fit(d);

		this.ctx.clearRect(0, 0, this.w, this.h);              // Clear background to support images with alpha
		this.ctx.imageSmoothingEnabled = this.config.smoothing; // Needs to be set before draw?
		this.ctx.drawImage(img, 0, 0, d.w, d.h, r.x, r.y, r.w, r.h);

		const a = this.config.area;
		if (a && this.config.showArea) {
			const sx = r.w / d.w;
			const sy = r.h / d.h;
			this.ctx.fillStyle = 'rgba(255,0,0,0.2)';
			this.ctx.strokeStyle = 'rgb(255,0,0)';
			this.ctx.lineWidth = 1;
			this.ctx.fillRect(r.x + a.x * sx, r.y + a.y * sy, a.w * sx, a.h * sy);
			this.ctx.strokeRect(r.x + a.x * sx, r.y + a.y * sy, a.w * sx, a.h * sy);
		}
	}

	// Rect of an image of size d on the canvas, in CSS pixels
	fit(d) {
		const cw = this.w;
		const ch = this.h;
		const ca = cw / ch;
		const ia = d.w / d.h;
		let iw, ih;

		if (this.config.scaleMode == 'cover') {
			if (ca > ia) {
				iw = cw;
				ih = iw / ia;
			} else {
				ih = ch;
				iw = ih * ia;
			}
		} else if (this.config.scaleMode == 'contain') {
			if (ca < ia) {
				iw = cw;
				ih = iw / ia;
			} else {
				ih = ch;
				iw = ih * ia;
			}
		} else { //this.config.scaleMode == 'auto'
			iw = d.w;
			ih = d.h;
		}

		return {
			x : Math.floor(cw/2 - iw/2),
			y : Math.floor(ch/2 - ih/2),
			w : Math.ceil(iw),
			h : Math.ceil(ih)
		}
	}

	// Maps a canvas point (CSS pixels) to image pixels;
	// null if no image is ready yet
	toImage(p) {
		let img = this.images[this.current];
		if (!img || !isReady(img)) img = this.images.find(i => i && isReady(i));
		if (!img) return null
		const d = dims(img);
		const r = this.fit(d);
		return {
			x : (p.x - r.x) / r.w * d.w,
			y : (p.y - r.y) / r.h * d.h
		}
	}

	size(w, h) {
		const r = this.config.hiDPI ? window.devicePixelRatio : 1;
		const c = this.ctx.canvas;
		c.width = Math.round(w * r);
		c.height = Math.round(h * r);
		c.style.width = w + 'px';
		c.style.height = h + 'px';
		this.w = w;
		this.h = h;
		// Resizing resets the context, so the transform is set once here
		this.ctx.setTransform(c.width / w, 0, 0, c.height / h, 0, 0);
		this.drawImage();
	}
}

// -- Callback functions for the sequencer object -----------------------------------

function imageLoad(self, e) {
	if (self.destroyed) return
	if (e.id > self.lastLoaded && self.config.showLoadedImages) { // to not have a back and forward hickup… but some images will be skipped
		self.current = e.id;
		self.drawImage(e.id);
		self.lastLoaded = e.id;
	}

	if (typeof self.config.imageLoad === 'function' ) {
		e.sequencer = self;
		self.config.imageLoad(e);
	}

	if (typeof self.imageLoad === 'function' ) {
		e.sequencer = self;
		self.imageLoad(e);
	}

	// The canvas size is determined and set from the first image loaded:
	if (e.id === 0) {
		if(self.config.fitFirstImage) {
			const d = dims(e.img);
			self.size(d.w, d.h);
			self.config.fitFirstImage = false;
		}
		// A later image may already be shown (showLoadedImages)
		if (self.current < 0) {
			self.current = 0;
			self.drawImage(0);
		}
	}
}

function queueComplete(self, e) {
	if (typeof self.config.queueComplete === 'function' ) {
		e.sequencer = self;
		self.config.queueComplete(e);
	}

	if (typeof self.queueComplete === 'function' ) {
		self.queueComplete(e);
	}

	self.run();
	if (!self.config.showLoadedImages && self.config.playMode !== 'none') {
		self.drawImage(0);
	}
}

function pointerPos(self, e) {
	const r = self.ctx.canvas.getBoundingClientRect();
	return {x: e.clientX - r.left, y: e.clientY - r.top}
}

// Pointer position inside the area, in image pixels; null if outside
function areaPos(self, e) {
	const a = self.config.area;
	const r = self.ctx.canvas.getBoundingClientRect();
	// The canvas may be scaled by CSS
	const p = self.toImage({
		x : (e.clientX - r.left) * self.w / r.width,
		y : (e.clientY - r.top) * self.h / r.height
	});
	if (!p || p.x < a.x || p.x >= a.x + a.w || p.y < a.y || p.y >= a.y + a.h) return null
	return {x: p.x - a.x, y: p.y - a.y}
}

function pointerDown(self, e) {
	if (!e.isPrimary) return
	if (self.config.area && !areaPos(self, e)) return
	// Keep receiving moves when the pointer leaves the canvas
	self.ctx.canvas.setPointerCapture(e.pointerId);
	const p = pointerPos(self, e);
	self.pointer = {
		x    : p.x,
		y    : p.y,
		down : true,
		currentId : self.current // TODO: this is a hack and needs a better solution...
	};
}

function pointerUp(self, e) {
	if (e.isPrimary) self.pointer.down = false;
}

function relativeMove(self, e) {
	if (!self.pointer.down || !e.isPrimary) return

	const t = self.images.length;
	const p = pointerPos(self, e);

	const dist = (p[self.axis] - self.pointer[self.axis]) * self.directionSign;

	let id = self.pointer.currentId + Math.floor(dist / self.config.pixelsPerFrame);
	if (self.config.loop === 'none') {
		const clamped = constrain(id, 0, t - 1);
		// Re-anchor at the edge, so reversing responds without first undoing the overshoot
		if (clamped != id) {
			self.pointer.currentId = clamped;
			self.pointer.x = p.x;
			self.pointer.y = p.y;
		}
		id = clamped;
	} else if (self.config.loop === 'pong') {
		// Triangle wave: 0..t-1..0
		const p2 = 2 * (t - 1) || 1;
		id = (id % p2 + p2) % p2;
		if (id >= t) id = p2 - id;
	} else {
		id = (id % t + t) % t;
	}

	if (id != self.current) {
		self.drawImage(id);
		self.current = id;
	}
}

function constrain(v, a, b){
	if (v < a) return a
	if (v > b) return b
	return v
}

function absoluteMove(self, e) {
	if (!e.isPrimary) return

	const t = self.images.length;
	let m, w;
	if (self.config.area) {
		const p = areaPos(self, e);
		if (!p) return
		m = p[self.axis];
		w = self.axis == 'x' ? self.config.area.w : self.config.area.h;
	} else {
		const r = self.ctx.canvas.getBoundingClientRect();
		w = self.axis == 'x' ? r.width : r.height;
		m = self.axis == 'x' ? e.clientX - r.left : e.clientY - r.top;
	}
	if (self.directionSign < 0) m = w - m - 1;

	const id = constrain(Math.floor(m / w * t), 0, t - 1);
	if (id != self.current) {
		self.drawImage(id);
		self.current = id;
	}
}

// TODO: break out in own module
// Loads list[from..to-1] into images[from..to-1]
function Preloader(images, list, from, to, imageLoadCallback, queueCompleteCallback) {
	const concurrentLoads = Math.min(to - from, 6);
	const pending = new Set();
	const owned = new Set();
	let next = from;
	let count = from;

	this.cancel = () => {
		next = to;
		// Only abort images created here, not the ones passed in
		for (const img of owned) if (pending.has(img)) img.src = '';
		pending.clear();
	};

	for (let i=0; i<concurrentLoads; i++) loadNext();

	function loadNext() {
		if (next >= to) return
		const id = next++;
		const item = list[id];
		const own = typeof item === 'string';
		const img = own ? new Image() : item;
		const done = () => {
			if (count < to) {
				loadNext();
			} else if (typeof queueCompleteCallback === 'function') {
				queueCompleteCallback({
					total : list.length
				});
			}
		};
		const loaded = () => {
			if (!pending.delete(img)) return // cancelled
			if (typeof imageLoadCallback === 'function') imageLoadCallback({
				id    : id,
				img   : img,
				count : ++count,
				total : list.length
			});
			done();
		};
		const failed = () => {
			if (!pending.delete(img)) return
			console.error('Error with: ' + (own ? item : 'image ' + id));
			count++;
			done();
		};
		pending.add(img);
		if (own) {
			owned.add(img);
			img.src = item;
		}
		images[id] = img;
		whenReady(img).then(loaded, failed);
	}
}

// Resolves when an image element has loaded and decoded;
// other sources (ImageBitmap, canvas) are ready as they are
function whenReady(img) {
	if (!(img instanceof HTMLImageElement)) return Promise.resolve()
	const load = img.complete ? Promise.resolve() : new Promise((resolve, reject) => {
		img.addEventListener('load', resolve, {once: true});
		img.addEventListener('error', reject, {once: true});
	});
	return load.then(() => {
		if (img.naturalWidth === 0) throw new Error('Broken image')
		// Decode off the main thread now, so the first draw doesn't stall
		return img.decode().catch(() => {})
	})
}

function isReady(img) {
	if (img instanceof HTMLImageElement) return img.complete && img.naturalWidth > 0
	return img !== undefined
}

// Intrinsic size: an image element's width may be its layout size
function dims(img) {
	return {
		w : img.naturalWidth || img.width,
		h : img.naturalHeight || img.height
	}
}

var sequencer = {
	make,
	instances
};

export { sequencer as default };
