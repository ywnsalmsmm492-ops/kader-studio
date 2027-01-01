// ====== الحالة ======
let originalDataUrl = null;
let processedDataUrl = null; // الناتج الحالي (مرفوع الدقة أو منزوع الخلفية)
let upscalerInstance = null;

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

// ====== أدوات مساعدة ======
function updateStatus(msg) { statusText.textContent = msg; }
function showLoading(msg) { loadingText.textContent = msg; loadingOverlay.hidden = false; }
function hideLoading() { loadingOverlay.hidden = true; }
function setButtonsDisabled(disabled) {
  enhanceBtn.disabled = disabled;
  removeBgBtn.disabled = disabled;
  resetBtn.disabled = disabled;
  downloadBtn.disabled = disabled;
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
    imageContainer.hidden = false;
    updateStatus(`✅ تم تحميل: ${file.name}`);
  };
  reader.readAsDataURL(file);
}

function displayImage(dataUrl) {
  return new Promise((resolve) => {
    previewImage.onload = () => resolve();
    previewImage.src = dataUrl;
  });
}

// ====== رفع الدقة بالذكاء الاصطناعي (ESRGAN Thick) ======
async function ensureUpscaler() {
  if (upscalerInstance) return upscalerInstance;
  if (typeof Upscaler === 'undefined' || typeof ESRGANThick2x === 'undefined') {
    throw new Error('مكتبة الذكاء الاصطناعي لم تُحمّل. تحقق من اتصالك.');
  }
  updateStatus('⏳ تحميل نموذج ESRGAN Thick (الأقوى جودة)...');
  showLoading('⏳ تحميل نموذج ESRGAN Thick...\n\nقد يستغرق هذا وقتاً في المرة الأولى (حجم النموذج ~28 ميجابايت).\nسيُخزَّن في المتصفح للاستخدامات القادمة.');
  upscalerInstance = new Upscaler({ model: ESRGANThick2x });
  return upscalerInstance;
}

async function enhanceImage() {
  if (!originalDataUrl) return;
  setButtonsDisabled(true);

  try {
    const upscaler = await ensureUpscaler();

    showLoading('✨ جاري رفع الدقة بالذكاء الاصطناعي...\n\nنموذج ESRGAN Thick هو الأبطأ لكنه الأعلى جودة.\nقد تستغرق العملية من 30 ثانية إلى عدة دقائق\nحسب حجم الصورة وقوة جهازك.');

    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = originalDataUrl;
    });

    const startTime = performance.now();
    const result = await upscaler.upscale(img);
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);

    // استخراج الصورة من الـ Tensor
    let canvas;
    if (typeof tf !== 'undefined' && result instanceof tf.Tensor) {
      const [h, w] = result.shape;
      canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      await tf.browser.toPixels(result, canvas);
    } else if (result instanceof HTMLCanvasElement) {
      canvas = result;
    } else if (result instanceof HTMLImageElement) {
      canvas = document.createElement('canvas');
      canvas.width = result.width;
      canvas.height = result.height;
      canvas.getContext('2d').drawImage(result, 0, 0);
    } else {
      throw new Error('نوع الناتج غير معروف');
    }

    processedDataUrl = canvas.toDataURL('image/png');
    await displayImage(processedDataUrl);

    hideLoading();
    updateStatus(`✅ تم رفع الدقة إلى ${canvas.width}×${canvas.height} بكسل (${elapsed} ثانية)`);

  } catch (err) {
    console.error(err);
    hideLoading();
    updateStatus('❌ فشل رفع الدقة: ' + (err.message || 'خطأ غير معروف'));
    alert('حدث خطأ أثناء رفع الدقة.\n\n' + (err.message || '') + '\n\nتحقق من اتصالك وحاول مرة أخرى.');
  } finally {
    setButtonsDisabled(false);
  }
}

// ====== إزالة الخلفية ======
async function removeBackground() {
  if (!originalDataUrl) return;
  setButtonsDisabled(true);

  try {
    showLoading('🪄 جاري إزالة الخلفية بالذكاء الاصطناعي...\n\nقد تستغرق العملية من 5 إلى 30 ثانية\nحسب حجم الصورة وقوة جهازك.');

    // تحويل data URL إلى Blob
    const res = await fetch(originalDataUrl);
    const blob = await res.blob();

    const startTime = performance.now();
    const resultBlob = await imglyRemoveBackground(blob);
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);

    const resultUrl = URL.createObjectURL(resultBlob);
    processedDataUrl = resultUrl;

    await displayImage(resultUrl);

    hideLoading();
    updateStatus(`✅ تمت إزالة الخلفية (${elapsed} ثانية)`);

  } catch (err) {
    console.error(err);
    hideLoading();
    updateStatus('❌ فشل إزالة الخلفية: ' + (err.message || 'خطأ غير معروف'));
    alert('حدث خطأ أثناء إزالة الخلفية.\n\n' + (err.message || '') + '\n\nتحقق من اتصالك وحاول مرة أخرى.');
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

// ====== ترحيب ======
console.log('%c Kader Studio ', 'background: linear-gradient(90deg, #667eea, #f093fb); color: white; font-size: 1.3em; padding: 8px; border-radius: 4px; font-weight: bold;');
console.log('✨ AI Image Upscaler + Background Remover — Powered by UpscalerJS (ESRGAN Thick) & @imgly/background-removal');
