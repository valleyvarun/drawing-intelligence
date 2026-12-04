"use strict";

const presentation = document.querySelector(".presentation");
const slides = Array.from(presentation.querySelectorAll(".slide"));
const visibleVideoSlides = new Set();
const activeVideos = new WeakSet();
const playbackVisibilityThreshold = 0.75;

function updateVideoPlayback(slide) {
  const slideIsActive = !document.hidden && visibleVideoSlides.has(slide);

  for (const video of slide.querySelectorAll("video")) {
    if (slideIsActive && !video.closest("[hidden]")) {
      if (activeVideos.has(video)) continue;
      activeVideos.add(video);
      video.currentTime = 0;
      video.play().catch(() => {
        // The browser may block autoplay.
      });
    } else {
      activeVideos.delete(video);
      video.pause();
    }
  }
}

const videoObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (entry.intersectionRatio >= playbackVisibilityThreshold) {
      visibleVideoSlides.add(entry.target);
    } else {
      visibleVideoSlides.delete(entry.target);
    }
    updateVideoPlayback(entry.target);
  }
}, { root: presentation, threshold: playbackVisibilityThreshold });

for (const slide of slides) {
  if (slide.querySelector("video")) videoObserver.observe(slide);
}

document.addEventListener("visibilitychange", () => {
  visibleVideoSlides.forEach(updateVideoPlayback);
});

for (const carousel of presentation.querySelectorAll(".video-carousel")) {
  const slide = carousel.closest(".slide");
  const pages = carousel.querySelectorAll(".video-carousel-page");
  const count = carousel.querySelector(".video-carousel-count");
  const previous = carousel.querySelector(".video-carousel-previous");
  const next = carousel.querySelector(".video-carousel-next");
  let currentIndex = 0;

  function showPage(index) {
    pages.forEach((page, pageIndex) => {
      page.hidden = pageIndex !== index;
    });
    currentIndex = index;
    count.textContent = `${currentIndex + 1}/${pages.length}`;
    updateVideoPlayback(slide);
  }

  previous.disabled = next.disabled = pages.length < 2;
  previous.addEventListener("click", () => showPage((currentIndex - 1 + pages.length) % pages.length));
  next.addEventListener("click", () => showPage((currentIndex + 1) % pages.length));
  showPage(0);
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const overlayVisibilityThreshold = 0.75;

for (const overlay of presentation.querySelectorAll(".video-carousel-title, .video-carousel-credit")) {
  const visibleText = overlay.querySelector("span");
  const fullText = visibleText.textContent;
  let typingTimer;

  overlay.setAttribute("aria-label", fullText);
  visibleText.setAttribute("aria-hidden", "true");
  visibleText.textContent = "";

  const overlayObserver = new IntersectionObserver((entries) => {
    clearInterval(typingTimer);
    visibleText.textContent = "";
    if (entries.at(-1).intersectionRatio < overlayVisibilityThreshold) return;

    if (reducedMotion.matches) {
      visibleText.textContent = fullText;
      return;
    }

    let length = 1;
    visibleText.textContent = fullText.slice(0, length);
    typingTimer = setInterval(() => {
      length += 1;
      visibleText.textContent = fullText.slice(0, length);
      if (length === fullText.length) clearInterval(typingTimer);
    }, 35);
  }, { root: presentation, threshold: overlayVisibilityThreshold });

  overlayObserver.observe(overlay.closest(".video-carousel-page"));
}

document.addEventListener("keydown", (event) => {
  const direction = {
    ArrowRight: 1,
    ArrowDown: 1,
    ArrowLeft: -1,
    ArrowUp: -1,
  }[event.key];

  if (!direction || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role='slider']")) return;

  event.preventDefault();
  if (event.repeat || !presentation.clientHeight) return;

  const currentIndex = Math.round(presentation.scrollTop / presentation.clientHeight);
  const nextIndex = Math.max(0, Math.min(slides.length - 1, currentIndex + direction));

  presentation.scrollTo({
    top: nextIndex * presentation.clientHeight,
    behavior: "instant",
  });
});
