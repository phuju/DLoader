const fields = {
  useCookies: document.getElementById('useCookies'),
  outDir: document.getElementById('outDir'),
  hideDrm: document.getElementById('hideDrm'),
  maxConcurrent: document.getElementById('maxConcurrent'),
};
const statusEl = document.getElementById('status');

const DEFAULTS = { useCookies: false, outDir: '', hideDrm: false, maxConcurrent: 3 };

chrome.storage.local.get(DEFAULTS).then((v) => {
  fields.useCookies.checked = v.useCookies;
  fields.outDir.value = v.outDir;
  fields.hideDrm.checked = v.hideDrm;
  fields.maxConcurrent.value = v.maxConcurrent;
});

for (const el of Object.values(fields)) {
  el.addEventListener('change', save);
  el.addEventListener('input', save);
}

let t;
function save() {
  clearTimeout(t);
  t = setTimeout(async () => {
    const mc = Math.min(5, Math.max(1, Number(fields.maxConcurrent.value) || 3));
    fields.maxConcurrent.value = mc;
    await chrome.storage.local.set({
      useCookies: fields.useCookies.checked,
      outDir: fields.outDir.value.trim(),
      hideDrm: fields.hideDrm.checked,
      maxConcurrent: mc,
    });
    statusEl.textContent = 'Saved ' + new Date().toLocaleTimeString();
  }, 250);
}
