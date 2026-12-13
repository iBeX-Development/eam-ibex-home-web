const canvas = document.getElementById("brandOrb");
const output = canvas.getContext("2d");
const buffer = document.createElement("canvas");
const input = buffer.getContext("2d", { willReadFrequently: true });
const media = document.createElement("video");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

canvas.width = 480;
canvas.height = 432;
buffer.width = canvas.width;
buffer.height = canvas.height * 2;

media.muted = true;
media.defaultMuted = true;
media.playsInline = true;
media.loop = true;
media.preload = "metadata";
media.src = "/brand-orb-planes.mp4";

let framePending = false;
let lastTime = -1;
let visible = true;

function drawFrame() {
  framePending = false;
  if (media.paused || reducedMotion.matches) return;
  if (media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && media.currentTime !== lastTime) {
    const { width, height } = canvas;
    input.drawImage(media, 0, 0, width, height * 2);
    const image = input.getImageData(0, 0, width, height * 2);
    const frame = output.createImageData(width, height);
    const offset = width * height * 4;
    frame.data.set(image.data.subarray(0, offset));
    for (let i = 0; i < offset; i += 4) frame.data[i + 3] = image.data[i + offset];
    output.putImageData(frame, 0, 0);
    canvas.classList.add("is-playing");
    lastTime = media.currentTime;
  }
  scheduleFrame();
}

function scheduleFrame() {
  if (framePending || media.paused || reducedMotion.matches) return;
  framePending = true;
  if (media.requestVideoFrameCallback) media.requestVideoFrameCallback(drawFrame);
  else requestAnimationFrame(drawFrame);
}

function syncPlayback() {
  if (reducedMotion.matches || document.hidden || !visible) {
    media.pause();
    if (reducedMotion.matches) {
      output.clearRect(0, 0, canvas.width, canvas.height);
      canvas.classList.remove("is-playing");
    }
    return;
  }
  media.play().then(scheduleFrame).catch(() => {});
}

new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  syncPlayback();
}).observe(canvas);
document.addEventListener("visibilitychange", syncPlayback);
reducedMotion.addEventListener("change", syncPlayback);
