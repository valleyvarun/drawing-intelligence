"use strict";

const presentation = document.querySelector(".presentation");
const slides = Array.from(presentation.querySelectorAll(".slide"));
const visibleVideoSlides = new Set();
const activeVideos = new WeakSet();
const playbackRequests = new WeakMap();
const playbackVisibilityThreshold = 0.75;

const openingVideo = document.querySelector("#harold-eve-video");
const openingPlayButton = document.querySelector(".opening-video-play");

openingPlayButton.hidden = !openingVideo.paused;
openingPlayButton.addEventListener("click", () => {
  openingVideo.play().catch(error => console.warn("Harold and Eve playback failed:", error));
});
openingVideo.addEventListener("play", () => {
  if (document.activeElement === openingPlayButton) openingVideo.focus({ preventScroll: true });
  openingPlayButton.hidden = true;
});
openingVideo.addEventListener("pause", () => {
  openingPlayButton.hidden = false;
});

function pauseVideo(video) {
  // Invalidate pending play attempts, including retries from a previous visit.
  playbackRequests.delete(video);
  video.pause();
}

function playVideo(video, onFailure = () => {}) {
  const request = {};
  playbackRequests.set(video, request);

  function attempt(retriesLeft) {
    if (playbackRequests.get(video) !== request || !activeVideos.has(video) ||
        document.hidden || video.closest("[hidden]")) return;

    video.play().catch((error) => {
      if (playbackRequests.get(video) !== request) return;
      // Rapid page changes can interrupt an asynchronous play request.
      if (error.name === "AbortError" && retriesLeft > 0) {
        setTimeout(() => attempt(retriesLeft - 1), 150);
      } else {
        console.warn("Video playback failed:", video.getAttribute("src"), error);
        onFailure();
      }
    });
  }

  attempt(2);
}

function updateVideoPlayback(slide) {
  const slideIsActive = !document.hidden && visibleVideoSlides.has(slide);

  for (const video of slide.querySelectorAll("video:not([controls])")) {
    if (slideIsActive && !video.closest("[hidden]")) {
      if (activeVideos.has(video)) continue;
      activeVideos.add(video);
      if (video.readyState >= 1) video.currentTime = 0;
      playVideo(video);
    } else {
      activeVideos.delete(video);
      pauseVideo(video);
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
  if (slide.querySelector("video:not([controls])")) videoObserver.observe(slide);
}

document.addEventListener("visibilitychange", () => {
  visibleVideoSlides.forEach(updateVideoPlayback);
});

const carouselBySlide = new Map();

for (const carousel of presentation.querySelectorAll(".image-carousel")) {
  const pages = carousel.querySelectorAll(".video-carousel-page");
  const count = carousel.querySelector(".video-carousel-count");
  let currentIndex = 0;

  function showPage(index) {
    pages.forEach((page, pageIndex) => { page.hidden = pageIndex !== index; });
    currentIndex = index;
    count.textContent = `${currentIndex + 1}/${pages.length}`;
  }

  carousel.querySelector(".video-carousel-previous").addEventListener("click", () =>
    showPage((currentIndex - 1 + pages.length) % pages.length));
  carousel.querySelector(".video-carousel-next").addEventListener("click", () =>
    showPage((currentIndex + 1) % pages.length));
  carouselBySlide.set(carousel.closest(".slide"), {
    get pageIndex() { return currentIndex; },
    pageCount: pages.length,
    showPage,
  });
  showPage(0);
}

for (const carousel of presentation.querySelectorAll(".video-carousel:not(.image-carousel)")) {
  const slide = carousel.closest(".slide");
  const pages = carousel.querySelectorAll(".video-carousel-page");
  const count = carousel.querySelector(".video-carousel-count");
  const previous = carousel.querySelector(".video-carousel-previous");
  const next = carousel.querySelector(".video-carousel-next");
  const toggle = carousel.querySelector(".video-toggle");
  const timeline = carousel.querySelector(".video-timeline");
  let currentIndex = 0;
  let currentVideo;
  let currentVideos = [];
  let cycleDuration = 0;
  let cyclePosition = 0;
  let cycleTimer;
  let cycleUpdatedAt = 0;
  let cyclePaused = false;
  const heldVideos = new Set();
  const pendingSeeks = new Map();

  function seekVideo(video, seconds) {
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      pendingSeeks.set(video, seconds);
      return;
    }
    pendingSeeks.delete(video);
    if (cycleDuration && seconds >= video.duration) {
      // Pause before seeking to the end so looping cannot wrap to the start.
      heldVideos.add(video);
      pauseVideo(video);
      video.currentTime = video.duration;
    } else {
      const wasHeld = heldVideos.delete(video);
      video.currentTime = Math.min(seconds, video.duration);
      if (wasHeld && !cyclePaused && activeVideos.has(video) && !document.hidden) {
        playVideo(video, syncPlayButton);
      }
    }
  }

  function syncCycleClock() {
    const running = cycleDuration > 0 && !cyclePaused && !document.hidden &&
      currentVideos.some(video => activeVideos.has(video) && (!video.paused || heldVideos.has(video)));
    if (running && cycleTimer === undefined) {
      cycleUpdatedAt = performance.now();
      cycleTimer = setInterval(() => {
        const now = performance.now();
        const nextPosition = cyclePosition + (now - cycleUpdatedAt) / 1000;
        cyclePosition = nextPosition % cycleDuration;
        cycleUpdatedAt = now;
        if (nextPosition >= cycleDuration) {
          for (const video of [...heldVideos]) seekVideo(video, cyclePosition);
        }
        syncTimeline();
      }, 100);
    } else if (!running && cycleTimer !== undefined) {
      clearInterval(cycleTimer);
      cycleTimer = undefined;
    }
  }

  function syncPlayButton() {
    const playing = cycleDuration ? !cyclePaused && currentVideos.some(video =>
      activeVideos.has(video) && (!video.paused || heldVideos.has(video))) :
      currentVideos.some(video => !video.paused);
    toggle.disabled = !currentVideo;
    toggle.toggleAttribute("data-playing", Boolean(playing));
    toggle.title = playing ? "Pause video" : "Play video";
    toggle.setAttribute("aria-label", toggle.title);
    syncCycleClock();
  }

  function syncTimeline() {
    const duration = cycleDuration || (Number.isFinite(currentVideo?.duration) ? currentVideo.duration : 0);
    const position = cycleDuration ? cyclePosition : duration ? currentVideo.currentTime : 0;
    timeline.disabled = !duration;
    timeline.max = duration;
    timeline.value = position;
    timeline.setAttribute("aria-label", cycleDuration ? "30-second playback cycle" : "Video position");
    timeline.style.setProperty("--progress", `${duration ? position / duration * 100 : 0}%`);
    timeline.setAttribute("aria-valuetext", `${Math.floor(position)} of ${Math.ceil(duration)} seconds`);
  }

  toggle.addEventListener("click", () => {
    if (!currentVideo || !activeVideos.has(currentVideo) || document.hidden) return;
    const shouldPause = cycleDuration ? !cyclePaused : currentVideos.some(video => !video.paused);
    if (cycleDuration) cyclePaused = shouldPause;
    for (const video of currentVideos) {
      if (shouldPause) {
        pauseVideo(video);
      } else if (!heldVideos.has(video)) {
        playVideo(video, syncPlayButton);
      }
    }
    syncPlayButton();
  });

  timeline.addEventListener("input", () => {
    if (!currentVideo || timeline.disabled) return;
    const seconds = timeline.valueAsNumber;
    if (cycleDuration) {
      cyclePosition = Math.min(seconds, cycleDuration);
      cycleUpdatedAt = performance.now();
    }
    for (const video of currentVideos) {
      seekVideo(video, seconds);
    }
    syncPlayButton();
    syncTimeline();
  });

  for (const video of carousel.querySelectorAll("video")) {
    video.addEventListener("loadedmetadata", () => {
      if (pendingSeeks.has(video)) seekVideo(video, pendingSeeks.get(video));
      syncTimeline();
    });
    for (const event of ["play", "pause", "ended"]) {
      video.addEventListener(event, syncPlayButton);
    }
    for (const event of ["durationchange", "timeupdate", "seeked"]) {
      video.addEventListener(event, syncTimeline);
    }
  }

  function showPage(index) {
    clearInterval(cycleTimer);
    cycleTimer = undefined;
    cyclePosition = 0;
    cyclePaused = false;
    heldVideos.clear();
    pendingSeeks.clear();
    cycleDuration = Number(pages[index].dataset.playbackCycle) || 0;
    pages.forEach((page, pageIndex) => {
      page.hidden = pageIndex !== index;
    });
    currentIndex = index;
    carousel.classList.toggle("playback-hidden", pages[index].hasAttribute("data-hide-playback"));
    currentVideos = Array.from(pages[index].querySelectorAll("video"));
    currentVideo = currentVideos[0];
    count.textContent = `${currentIndex + 1}/${pages.length}`;
    updateVideoPlayback(slide);
    syncPlayButton();
    syncTimeline();
  }

  previous.disabled = next.disabled = pages.length < 2;
  previous.addEventListener("click", () => showPage((currentIndex - 1 + pages.length) % pages.length));
  next.addEventListener("click", () => showPage((currentIndex + 1) % pages.length));
  carouselBySlide.set(slide, {
    get pageIndex() { return currentIndex; },
    pageCount: pages.length,
    showPage,
  });
  showPage(0);
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const overlayVisibilityThreshold = 0.75;

for (const overlay of presentation.querySelectorAll(".video-carousel-title, .video-carousel-credit, .source-credit")) {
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

  overlayObserver.observe(overlay.closest(".video-carousel-page") || overlay.closest(".slide"));
}

document.addEventListener("keydown", (event) => {
  const angleKey = event.key === "<" || event.key === ">";
  const direction = {
    ">": 1,
    "<": -1,
    ArrowRight: 1,
    ArrowDown: 1,
    ArrowLeft: -1,
    ArrowUp: -1,
  }[event.key];

  if (!direction || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && !angleKey)) return;
  if (event.target instanceof Element && event.target.closest("input, textarea, select, video[controls], [contenteditable], [role='slider']")) return;

  event.preventDefault();
  if (event.repeat || !presentation.clientHeight) return;

  const currentIndex = Math.round(presentation.scrollTop / presentation.clientHeight);
  const horizontal = angleKey || event.key === "ArrowRight" || event.key === "ArrowLeft";
  const carousel = carouselBySlide.get(slides[currentIndex]);
  if (horizontal && carousel) {
    const nextPage = carousel.pageIndex + direction;
    if (nextPage >= 0 && nextPage < carousel.pageCount) {
      carousel.showPage(nextPage);
      return;
    }
  }

  const nextIndex = currentIndex + direction;
  if (!slides[nextIndex]) return;
  const nextCarousel = carouselBySlide.get(slides[nextIndex]);
  if (horizontal && nextCarousel) {
    nextCarousel.showPage(direction > 0 ? 0 : nextCarousel.pageCount - 1);
  }

  presentation.scrollTo({
    top: nextIndex * presentation.clientHeight,
    behavior: reducedMotion.matches ? "instant" : "smooth",
  });
});
