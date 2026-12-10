(() => {
  "use strict";

  const presentation = document.querySelector(".presentation");
  const slides = Array.from(presentation.querySelectorAll(".slide"));
  const canvas = document.createElement("canvas");
  canvas.className = "drawing-overlay";
  canvas.setAttribute("aria-hidden", "true");
  const toolbar = document.createElement("div");
  toolbar.className = "drawing-tools";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Drawing tools");
  toolbar.hidden = true;

  const drawButton = document.createElement("button");
  drawButton.type = "button";
  drawButton.textContent = "Draw";
  drawButton.title = "Toggle drawing (Escape to stop)";
  drawButton.setAttribute("aria-pressed", "false");
  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.textContent = "Clear";
  clearButton.title = "Clear drawings on this slide";
  toolbar.append(drawButton, clearButton);
  document.body.append(canvas, toolbar);

  const context = canvas.getContext("2d");
  const drawings = new Map(slides.map(slide => [slide, []]));
  const color = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  let activeSlide;
  let activeStroke;
  let pointerId;
  let enabled = false;
  let width;
  let height;

  function endStroke() {
    if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
    pointerId = undefined;
    activeStroke = undefined;
  }

  function paintStroke(points) {
    context.beginPath();
    context.moveTo(points[0].x * width, points[0].y * height);
    for (const point of points.slice(1)) {
      context.lineTo(point.x * width, point.y * height);
    }
    // A tap leaves a dot as well as supporting full pen strokes.
    if (points.length === 1) {
      context.arc(points[0].x * width, points[0].y * height, 2, 0, Math.PI * 2);
      context.fill();
    } else {
      context.stroke();
    }
  }

  function render() {
    context.clearRect(0, 0, width, height);
    for (const stroke of drawings.get(activeSlide) || []) paintStroke(stroke);
  }

  function resize() {
    endStroke();
    width = window.innerWidth;
    height = window.innerHeight;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.strokeStyle = context.fillStyle = color;
    context.lineWidth = 4;
    context.lineCap = context.lineJoin = "round";
    render();
  }

  function syncSlide() {
    const index = Math.max(0, Math.min(slides.length - 1,
      Math.round(presentation.scrollTop / (presentation.clientHeight || 1))));
    if (slides[index] === activeSlide) return;
    endStroke();
    activeSlide = slides[index];
    render();
  }

  function positionToolbar() {
    const frame = activeSlide?.querySelector(".slide-frame");
    const viewport = presentation.getBoundingClientRect();
    const bounds = frame?.getBoundingClientRect();
    if (!bounds || bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
      toolbar.hidden = true;
      if (!bounds && enabled) setEnabled(false);
      return;
    }

    const inset = 6;
    const left = bounds.left + inset;
    const bottom = bounds.bottom - inset;
    const page = frame.querySelector(".video-carousel-page:not([hidden])");
    let right = page ? page.getBoundingClientRect().left : bounds.right;
    const obstacles = frame.querySelectorAll(page
      ? ".video-carousel-previous"
      : ".temporary-video-preview, .temporary-note, .temporary-wip-badge");
    // Allow for the height of the toolbar when the two buttons wrap.
    for (const obstacle of obstacles) {
      const rect = obstacle.getBoundingClientRect();
      if (rect.top < bottom && rect.bottom > bottom - 94) {
        right = Math.min(right, rect.left);
      }
    }

    const space = right - left - inset;
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    toolbar.hidden = space < 2.75 * rootFontSize + 8 || bounds.height < 106;
    if (toolbar.hidden && enabled) setEnabled(false);
    toolbar.style.setProperty("--drawing-space", `${space}px`);
    toolbar.style.left = `${left}px`;
    toolbar.style.bottom = `${window.innerHeight - bottom}px`;
  }

  function setEnabled(value) {
    endStroke();
    enabled = value;
    canvas.classList.toggle("is-drawing", enabled);
    drawButton.setAttribute("aria-pressed", String(enabled));
  }

  function point(event) {
    return { x: event.clientX / width, y: event.clientY / height };
  }

  drawButton.addEventListener("click", () => setEnabled(!enabled));
  clearButton.addEventListener("click", () => {
    endStroke();
    drawings.set(activeSlide, []);
    render();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") setEnabled(false);
  });

  canvas.addEventListener("pointerdown", event => {
    if (!enabled || event.button !== 0 || pointerId !== undefined) return;
    event.preventDefault();
    syncSlide();
    pointerId = event.pointerId;
    canvas.setPointerCapture(pointerId);
    activeStroke = [point(event)];
    drawings.get(activeSlide).push(activeStroke);
    paintStroke(activeStroke);
  });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerId !== pointerId || !activeStroke) return;
    const previous = activeStroke.at(-1);
    const samples = event.getCoalescedEvents?.() || [];
    const next = (samples.length ? samples : [event]).map(point);
    activeStroke.push(...next);
    paintStroke([previous, ...next]);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(name, event => {
      if (event.pointerId === pointerId) endStroke();
    });
  }
  window.addEventListener("blur", endStroke);

  // Keep wheel navigation available while the drawing surface captures input.
  canvas.addEventListener("wheel", event => {
    if (event.ctrlKey) return;
    event.preventDefault();
    endStroke();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? presentation.clientHeight : 1;
    presentation.scrollBy({ top: event.deltaY * unit, behavior: "instant" });
  }, { passive: false });
  presentation.addEventListener("scroll", () => {
    syncSlide();
    positionToolbar();
  }, { passive: true });
  const layoutObserver = new ResizeObserver(positionToolbar);
  layoutObserver.observe(presentation);
  window.addEventListener("resize", resize);
  resize();
  syncSlide();
  positionToolbar();
})();
