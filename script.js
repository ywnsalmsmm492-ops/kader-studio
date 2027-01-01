// ====== الحالة ======
let originalDataUrl = null;
let processedDataUrl = null;
let upscalerInstance = null;
let timerInterval = null;
let loadingBaseMessage = '';
let loadingProgress = null;

// ====== حدود الأمان (تجنب تجاوز WebGL / الذاكرة) ======
const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.maxTouchPoints > 1 && !window.matchMedia('(pointer: fine)').matches);

const MAX_OUTPUT_DIM = IS_MOBILE ? 4096 : 8192; // الحد الأقصى لأبعاد الناتج بعد الرفع
const MAX_BG_DIM = 4096;                        // الحد الأقصى لأبعاد إزالة الخلفية

// ====== العناصر ======
const imageInput = document.getElementById('imageInput');
const enhanceBtn = document.getElementById('enhanceBtn');
const removeBgBtn = document.getElementById('removeBgBtn');
const resetBtn = document.getElementById('resetBtn');
const downloadBtn = document.getElementById('downloadBtn');
const placeholderText = document.getElementById('placeholderText');
const imageContainer = document.getElementById('imageContainer');
const previewImage = document.getElementById('previewImage');
const loadingOverlay = document.getElementById('loadingOverlay');
const loadingText = document.getElementById('loadingText');
const statusText = document.getElementById('statusText');
const dropZone = document.getElementById('dropZone');

// ====== إخفاء أولي مضمون ======
loadingOverlay.hidden = true;
loadingOverlay.style.display = 'none';
imageContainer.hidden = true;
imageContainer.style.display = 'none';

// ====== أدوات مساعدة ======
function updateStatus(msg) { statusText.textContent = msg; }

function renderLoading(sec) {
  let text = loadingBaseMessage;
  if (loadingProgress !== null) {
    text = `🪄 إزالة الخلفية... ${loadingProgress}%`;
  }
  if (sec !== undefined) {
    text += `\n\n⏱️ مضى: ${sec} ثانية`;
  }
  loadingText.textContent = text;
}

function showLoading(msg) {
  loadingBaseMessage = msg.split('\n⏱️')[0];
  loadingProgress = null;
  renderLoading();
  loadingOverlay.hidden = false;
  loadingOverlay.style.display = 'flex';
  if (timerInterval) clearInterval(timerInterval);
  const start = Date.now();
  timerInterval = setInterval(() => {
    const sec = Math.floor((Date.now() - start) / 1000);
    renderLoading(sec);
  }, 1000);
}

function setLoadingProgress(percent) {
  loadingProgress = percent;
  renderLoading();
}

function hideLoading() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
  loadingProgress = null;
  loadingOverlay.hidden = true;
  loadingOverlay.style.display = 'none';
}

function setButtonsDisabled(disabled) {
  enhanceBtn.disabled = disabled;
  removeBgBtn.disabled = disabled;
  resetBtn.disabled = disabled;
  downloadBtn.disabled = disabled;
}

// ====== كشف المكتبات (آمن) ======
function detectGlobals() {
  return {
    tf: typeof tf !== 'undefined',
    Upscaler: typeof window.Upscaler !== 'undefined',
    ESRGANThick2x: typeof window.ESRGANThick2x !== 'undefined',
    ESRGANThick: typeof window.ESRGANThick !== 'undefined',
    removeBackground: typeof window.removeBackground === 'function',
    imglyRemoveBackground: typeof window.imglyRemoveBackground !== 'undefined',
  };
}

function getUpscalerModel() {
  return (
    window.ESRGANThick2x ||
    window.ESRGANThick ||
    window['@upscalerjs/esrgan-thick']
  );
}

function getRemoveBgFunction() {
  if (typeof window.removeBackground === 'function') return window.removeBackground;
  if (typeof window.imglyRemoveBackground === 'function') return window.imglyRemoveBackground;
  if (window.imgly && typeof window.imgly.removeBackground === 'function') return window.imgly.removeBackground;
  if (window.ImglyBackgroundRemoval && typeof window.ImglyBackgroundRemoval.removeBackground === 'function') {
    return window.ImglyBackgroundRemoval.removeBackground;
  }
  return null;
}

// ====== تحميل الصورة ======
async function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    alert('الرجاء اختيار ملف صورة صالح');
    return;
  }
  updateStatus('⏳ جاري تحميل الصورة...');
  const reader = new FileReader();
  reader.onload = async (e) => {
    originalDataUrl = e.target.result;
    processedDataUrl = null;
    await displayImage(originalDataUrl);
    setButtonsDisabled(false);
    placeholderText.hidden = true;
    placeholderText.style.display = 'none';
    imageContainer.hidden = false;
    imageContainer.style.display = 'flex';
    updateStatus(`✅ تم تحميل: ${file.name}`);
  };
  reader.readAsDataURL(file);
}

function displayImage(dataUrl) {
  return new Promise((resolve, reject) => {
    previewImage.onload = () => resolve();
    previewImage.onerror = () => reject(new Error('فشل عرض الصورة'));
    previewImage.src = dataUrl;
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('فشل تحميل الصورة للمعالجة'));
    img.src = src;
  });
}

// ====== تصغير صورة (Canvas) — يُستخدم لتجنب تجاوز حدود WebGL ======
async function downscaleImage(img, scale) {
  const inW = Math.max(1, Math.floor(img.naturalWidth * scale));
  const inH = Math.max(1, Math.floor(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = inW;
  c.height = inH;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, inW, inH);
  const scaledImg = await loadImageElement(c.toDataURL('image/png'));
  return { scaledImg, inW, inH };
}

// ====== رفع الدقة بالذكاء الاصطناعي ======
async function ensureUpscaler() {
  if (upscalerInstance) return upscalerInstance;

  if (typeof window.Upscaler === 'undefined') {
    throw new Error('مكتبة Upscaler لم تُحمّل — تحقق من اتصالك');
  }
  if (typeof tf === 'undefined') {
    throw new Error('TensorFlow.js لم يُحمّل');
  }
  const Model = getUpscalerModel();
  if (!Model) {
    console.error('Globals check:', detectGlobals());
    console.error('Candidate globals:', Object.keys(window).filter(k => /esrgan|upscal/i.test(k)));
    throw new Error('نموذج ESRGAN لم يُحمّل — تحقق من اتصالك');
  }

  updateStatus('⏳ تحميل نموذج ESRGAN Thick (~67MB)...');
  showLoading('⏳ تحميل نموذج ESRGAN Thick (~67MB)...\n\nمرة واحدة فقط — سيُخزن في المتصفح.\nلا تغلق الصفحة على بيانات الجوال.');

  upscalerInstance = new window.Upscaler({ model: Model });
  if (typeof upscalerInstance.getModel === 'function') {
    await upscalerInstance.getModel();
  }
  return upscalerInstance;
}

async function enhanceImage() {
  if (!originalDataUrl) return;
  setButtonsDisabled(true);

  try {
    const upscaler = await ensureUpscaler();
    showLoading('✨ جاري رفع الدقة بالذكاء الاصطناعي...\n\nنموذج ESRGAN Thick هو الأعلى جودة.\nقد تستغرق المعالجة دقائق على الجوال.');

    const img = await loadImageElement(originalDataUrl);

    // ---- تقييد الأبعاد لتجنب تجاوز حد WebGL (16384) والذاكرة ----
    const outW0 = img.naturalWidth * 2;
    const outH0 = img.naturalHeight * 2;
    let inputSource = img;
    let wasDownscaled = false;
    let downscaledTo = null;

    if (outW0 > MAX_OUTPUT_DIM || outH0 > MAX_OUTPUT_DIM) {
      const scale = Math.min(MAX_OUTPUT_DIM / outW0, MAX_OUTPUT_DIM / outH0);
      const { scaledImg, inW, inH } = await downscaleImage(img, scale);
      inputSource = scaledImg;
      wasDownscaled = true;
      downscaledTo = `${inW}×${inH}`;
      updateStatus(`⚠️ الصورة كبيرة (${img.naturalWidth}×${img.naturalHeight}) — جاري تصغيرها إلى ${inW}×${inH} ثم رفع الدقة`);
    }

    const startTime = performance.now();

    // patchSize يقسم الصورة لأجزاء صغيرة (يمنع خطأ texture size)
    const result = await upscaler.upscale(inputSource, {
      patchSize: 128,
      padding: 2,
    });

    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);

    let canvas;
    let tensorToDispose = null;
    if (typeof tf !== 'undefined' && result instanceof tf.Tensor) {
      tensorToDispose = result;
      const [h, w] = result.shape;
      canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      await tf.browser.toPixels(result, canvas);
    } else if (result instanceof HTMLCanvasElement) {
      canvas = result;
    } else if (result instanceof HTMLImageElement) {
      canvas = document.createElement('canvas');
      canvas.width = result.naturalWidth || result.width;
      canvas.height = result.naturalHeight || result.height;
      canvas.getContext('2d').drawImage(result, 0, 0);
    } else {
      throw new Error('نوع الناتج غير معروف');
    }

    processedDataUrl = canvas.toDataURL('image/png');
    if (tensorToDispose) tensorToDispose.dispose();

    await displayImage(processedDataUrl);

    hideLoading();
    const note = wasDownscaled ? ` (تم تصغير الأصل إلى ${downscaledTo} تلقائياً)` : '';
    updateStatus(`✅ تم رفع الدقة إلى ${canvas.width}×${canvas.height} (${elapsed}ث)${note}`);

  } catch (err) {
    console.error('enhanceImage failed:', err);
    hideLoading();
    updateStatus('❌ فشل رفع الدقة: ' + (err.message || 'خطأ'));
    alert('حدث خطأ أثناء رفع الدقة.\n\n' + (err.message || ''));
  } finally {
    setButtonsDisabled(false);
  }
}

// ====== تجهيز Blob للمعالجة مع تقييد الأبعاد ======
async function prepareBlobForProcessing(dataUrl, maxDim) {
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  if (w <= maxDim && h <= maxDim) {
    const res = await fetch(dataUrl);
    return await res.blob();
  }

  const scale = Math.min(maxDim / w, maxDim / h);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.floor(w * scale));
  c.height = Math.max(1, Math.floor(h * scale));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);

  return await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

// ====== إزالة الخلفية ======
async function removeBackground() {
  if (!originalDataUrl) return;

  const removeBg = getRemoveBgFunction();
  if (!removeBg) {
    console.error('Globals check:', detectGlobals());
    console.error('imgly-related globals:', Object.keys(window).filter(k => /imgly|remov/i.test(k)));
    alert('مكتبة إزالة الخلفية لم تُحمّل بعد.\n\nتحقق من الاتصال بالإنترنت، وإن استمرت المشكلة أعد تحميل الصفحة (Ctrl+Shift+R).');
    updateStatus('❌ مكتبة إزالة الخلفية غير متاحة');
    return;
  }

  setButtonsDisabled(true);
  try {
    showLoading('🪄 تحميل نموذج إزالة الخلفية (~44MB)...\n\nسيبدأ التحميل ثم المعالجة تلقائياً.');

    const blob = await prepareBlobForProcessing(originalDataUrl, MAX_BG_DIM);

    const startTime = performance.now();
    const resultBlob = await removeBg(blob, {
      progress: (key, current, total) => {
        if (total > 0) {
          const percent = Math.round((current / total) * 100);
          setLoadingProgress(percent);
        }
      },
    });
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);

    const resultUrl = URL.createObjectURL(resultBlob);
    processedDataUrl = resultUrl;
    await displayImage(resultUrl);

    hideLoading();
    updateStatus(`✅ تمت إزالة الخلفية (${elapsed} ثانية)`);

  } catch (err) {
    console.error('removeBackground failed:', err);
    hideLoading();
    updateStatus('❌ فشل إزالة الخلفية: ' + (err.message || 'خطأ'));
    alert('حدث خطأ أثناء إزالة الخلفية.\n\n' + (err.message || ''));
  } finally {
    setButtonsDisabled(false);
  }
}

// ====== إعادة الأصل ======
async function resetImage() {
  if (!originalDataUrl) return;
  processedDataUrl = null;
  await displayImage(originalDataUrl);
  updateStatus('🔄 تمت الاستعادة إلى الصورة الأصلية');
}

// ====== التحميل ======
async function downloadImage() {
  const dataUrl = processedDataUrl || originalDataUrl;
  if (!dataUrl) return;

  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `kader-studio-${processedDataUrl ? 'processed' : 'original'}-${Date.now()}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  updateStatus('⬇️ تم التحميل');
}

// ====== الأحداث ======
imageInput.addEventListener('change', (e) => loadImageFile(e.target.files[0]));
enhanceBtn.addEventListener('click', enhanceImage);
removeBgBtn.addEventListener('click', removeBackground);
resetBtn.addEventListener('click', resetImage);
downloadBtn.addEventListener('click', downloadImage);

// ====== السحب والإفلات ======
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file) loadImageFile(file);
});

// ====== فحص أولي عند تحميل الصفحة (بعد تحميل كل شيء) ======
window.addEventListener('load', () => {
  console.log('🔍 Globals check:', detectGlobals());
  setTimeout(() => console.log('🔍 Globals check (after module):', detectGlobals()), 3000);
});
