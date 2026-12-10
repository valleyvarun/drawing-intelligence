// Run with Node 22+: node tests/video-playback.cjs
// Uses installed Chrome/Edge; override its location with CHROME_PATH.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const executable = [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executable, 'Set CHROME_PATH to an installed Chromium browser');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'drawing-video-test-'));
  const browser = spawn(executable, ['--headless=new', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1440,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let socket;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(100);
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let id = 0;
    const pending = new Map();
    const errors = [];
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
      if (message.id) {
        const callback = pending.get(message.id);
        pending.delete(message.id);
        callback(message);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), 20000);
      pending.set(requestId, message => {
        clearTimeout(timer);
        message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
      });
      socket.send(JSON.stringify({ id: requestId, method, params }));
    });
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const until = async (expression, label) => {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(expression)) return;
        await delay(100);
      }
      throw new Error(`Timed out: ${label}`);
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: pathToFileURL(path.resolve(__dirname, '../index.html')).href });
    await until('typeof carouselBySlide !== "undefined" && carouselBySlide.size === document.querySelectorAll(".video-carousel").length', 'page initialization');
    const misplacedFrames = await evaluate(`Array.from(document.querySelectorAll('.slide > .slide-frame')).filter(frame => {
      const slide = frame.parentElement;
      const bounds = slide.getBoundingClientRect();
      const content = frame.getBoundingClientRect();
      const padding = getComputedStyle(slide);
      return Math.abs(content.top - bounds.top - parseFloat(padding.paddingTop)) > 1 ||
        Math.abs(bounds.bottom - content.bottom - parseFloat(padding.paddingBottom)) > 1;
    }).map(frame => frame.parentElement.id)`);
    assert.deepEqual(misplacedFrames, [], 'Each slide frame should fill the slide between its top and bottom padding');
    await evaluate(`window.targetVideo = document.querySelector('#slide-3 .carousel-left-video');
      window.slideThree = document.querySelector('#slide-3');
      window.carouselThree = carouselBySlide.get(slideThree);
      presentation.scrollTo({ top: 2 * presentation.clientHeight, behavior: 'instant' });
      carouselThree.showPage(2);`);
    await until('!targetVideo.paused && targetVideo.currentTime > 0.2 && targetVideo.readyState >= 2', 'initial playback');
    assert.equal(await evaluate('targetVideo.error'), null);
    console.log('PASS: cold-load playback with the default browser autoplay policy');

    for (let i = 0; i < 12; i++) {
      await evaluate(`carouselThree.showPage(${i % 2 ? 1 : 3}); carouselThree.showPage(2);`);
      await until('!targetVideo.paused && targetVideo.currentTime > 0.1', 'repeat entry');
    }
    console.log('PASS: 12 repeated page exits and returns');
    await evaluate('targetVideo.currentTime = targetVideo.duration - 0.2');
    await until('targetVideo.currentTime < 2 && !targetVideo.paused', 'loop wraparound');
    console.log('PASS: video loops');

    await evaluate(`window.realPlay = targetVideo.play.bind(targetVideo);
      window.playCalls = 0;
      targetVideo.play = function() {
        playCalls++;
        return playCalls === 1 ? Promise.reject(new DOMException('Injected interruption', 'AbortError')) : realPlay();
      };
      carouselThree.showPage(1); carouselThree.showPage(2);`);
    await until('playCalls >= 2 && !targetVideo.paused && targetVideo.currentTime > 0.1', 'interrupted play recovery');
    console.log('PASS: interrupted play retries successfully');
    await evaluate('playCalls = 0; carouselThree.showPage(1); carouselThree.showPage(2);');
    await delay(50);
    await evaluate('carouselThree.showPage(3)');
    await delay(350);
    assert.equal(await evaluate('targetVideo.paused && playCalls === 1'), true);
    console.log('PASS: leaving the page cancels pending retries');

    await evaluate(`targetVideo.play = realPlay; carouselThree.showPage(2);
      document.querySelector('#slide-3 .video-toggle').click();`);
    await delay(350);
    assert.equal(await evaluate('targetVideo.paused'), true);
    await evaluate("document.querySelector('#slide-3 .video-toggle').click()");
    await until('!targetVideo.paused && targetVideo.currentTime > 0.1', 'manual resume');
    await evaluate("presentation.scrollTo({ top: 3 * presentation.clientHeight, behavior: 'instant' })");
    await until('targetVideo.paused', 'slide exit pauses playback');
    await evaluate("presentation.scrollTo({ top: 2 * presentation.clientHeight, behavior: 'instant' })");
    await until('!targetVideo.paused && targetVideo.currentTime > 0.1', 'slide return resumes playback');
    console.log('PASS: manual pause/resume and slide exit/return');
    await evaluate(`window.slideFive = document.querySelector('#slide-5');
      window.animationVideo = slideFive.querySelector('video');
      presentation.scrollTo({ top: 4 * presentation.clientHeight, behavior: 'instant' });`);
    await until(`slideFive.querySelector('.video-carousel-image').naturalWidth > 0`, 'slide 5 diagram loads');
    await until(`(() => {
      const toolbar = document.querySelector('.drawing-tools').getBoundingClientRect();
      const frame = slideFive.querySelector('.slide-frame').getBoundingClientRect();
      const page = slideFive.querySelector('.video-carousel-page:not([hidden])').getBoundingClientRect();
      return toolbar.width > 0 && toolbar.left > frame.left && toolbar.right < page.left &&
        toolbar.top > frame.top && toolbar.bottom < frame.bottom;
    })()`, 'drawing toolbar fits inside the left frame margin');
    const visibleSlideFiveTitleIsTyped = `(() => {
      const title = slideFive.querySelector('.video-carousel-page:not([hidden]) .video-carousel-title');
      return title.querySelector('span').textContent === title.getAttribute('aria-label');
    })()`;
    await until(visibleSlideFiveTitleIsTyped, 'slide 5 page 1 typewriter title');
    assert.equal(await evaluate(`slideFive.querySelector('.video-carousel-count').textContent === '1/2' &&
      !slideFive.querySelector('.video-carousel-image').closest('.video-carousel-page').hidden &&
      animationVideo.closest('.video-carousel-page').hidden &&
      getComputedStyle(slideFive.querySelector('.video-toggle')).visibility === 'hidden'`), true);
    await evaluate("slideFive.querySelector('.video-carousel-next').click()");
    await until('!animationVideo.paused && animationVideo.currentTime > 0.2', 'slide 5 playback');
    await until(visibleSlideFiveTitleIsTyped, 'slide 5 page 2 typewriter title');
    assert.equal(await evaluate(`slideFive.querySelectorAll('.video-carousel-page').length === 2 &&
      slideFive.querySelector('.video-carousel-count').textContent === '2/2' &&
      !slideFive.querySelector('[class*="temporary"], .rough-frame') &&
      getComputedStyle(slideFive.querySelector('.video-toggle')).visibility === 'visible' &&
      getComputedStyle(slideFive.querySelector('.video-carousel-caption')).textAlign === 'left' &&
      !animationVideo.error`), true);
    await evaluate("slideFive.querySelector('.video-carousel-previous').click()");
    await until("animationVideo.paused && slideFive.querySelector('.video-carousel-count').textContent === '1/2'", 'slide 5 return to diagram');
    await evaluate("presentation.scrollTo({ top: 5 * presentation.clientHeight, behavior: 'instant' })");
    await until("document.querySelector('.drawing-tools').hidden", 'toolbar stays off the final slide video grid');
    console.log('PASS: slide 5 diagram, video playback, typewriter titles, caption placement, and drawing toolbar');
    assert.deepEqual(errors, [], 'No uncaught browser exceptions');
    await send('Browser.close');
  } finally {
    if (socket) socket.close();
    if (browser.exitCode === null) browser.kill();
    // The unique profile is under the OS temporary directory, never the workspace.
    assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(profile).startsWith('drawing-video-test-'));
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; }
      catch { await delay(100); }
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
