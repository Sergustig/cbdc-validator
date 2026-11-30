const modeSingle = document.getElementById('modeSingle');
const modeBulk = document.getElementById('modeBulk');
const singleSection = document.getElementById('singleSection');
const bulkSection = document.getElementById('bulkSection');

const xsdMainInput = document.getElementById('xsdMain');
const xsdImportedInput = document.getElementById('xsdImported');
const xmlInput = document.getElementById('xmlFile');
const processContentsSelect = document.getElementById('processContents');
const skipImportedCheckbox = document.getElementById('skipImported');
const importedField = document.getElementById('importedField');
const processContentsField = document.getElementById('processContentsField');

const xsdDirInput = document.getElementById('xsdDir');
const xmlDirInput = document.getElementById('xmlDir');

const resultBox = document.getElementById('result');
const validateBtn = document.getElementById('validateBtn');

async function pickFile(input, title, filters) {
  const file = await window.api.pickFile({ title, filters });
  if (file) input.value = file;
}

async function pickDir(input, title) {
  const dir = await window.api.pickDirectory({ title });
  if (dir) input.value = dir;
}

// --- Одиночный режим ---
document.getElementById('pickXsdMain').addEventListener('click', () =>
  pickFile(xsdMainInput, 'Выберите основной XSD', [{ name: 'XSD', extensions: ['xsd'] }])
);

document.getElementById('pickXsdImported').addEventListener('click', () => {
  if (skipImportedCheckbox.checked) return;
  pickFile(xsdImportedInput, 'Выберите вложенный XSD', [{ name: 'XSD', extensions: ['xsd'] }]);
});

document.getElementById('pickXml').addEventListener('click', () =>
  pickFile(xmlInput, 'Выберите XML', [{ name: 'XML', extensions: ['xml'] }])
);

function applySkipImportedState() {
  const skip = skipImportedCheckbox.checked;
  xsdImportedInput.disabled = skip;
  document.getElementById('pickXsdImported').disabled = skip;

  if (skip) {
    processContentsSelect.value = 'skip';
    processContentsSelect.disabled = true;
    importedField.classList.add('muted');
    processContentsField.classList.add('muted');
  } else {
    processContentsSelect.disabled = false;
    importedField.classList.remove('muted');
    processContentsField.classList.remove('muted');
  }
}

skipImportedCheckbox.addEventListener('change', applySkipImportedState);
applySkipImportedState();

// --- Массовый режим ---
document.getElementById('pickXsdDir').addEventListener('click', () =>
  pickDir(xsdDirInput, 'Выберите папку с XSD')
);

document.getElementById('pickXmlDir').addEventListener('click', () =>
  pickDir(xmlDirInput, 'Выберите папку с XML')
);

// --- Переключение режима ---
function applyMode() {
  const bulk = modeBulk.checked;
  singleSection.classList.toggle('hidden', bulk);
  bulkSection.classList.toggle('hidden', !bulk);
  resultBox.className = 'result hidden';
  resultBox.textContent = '';
}

modeSingle.addEventListener('change', applyMode);
modeBulk.addEventListener('change', applyMode);
applyMode();

// --- Кнопка «Проверить» ---
validateBtn.addEventListener('click', async () => {
  resultBox.className = 'result';
  resultBox.textContent = 'Проверка…';

  if (modeBulk.checked) {
    // Массовый режим
    const payload = {
      xsdDir: xsdDirInput.value || null,
      xmlDir: xmlDirInput.value || null
    };
    if (!payload.xsdDir) {
      resultBox.classList.add('fail');
      resultBox.textContent = 'Не выбрана папка с XSD.';
      return;
    }
    if (!payload.xmlDir) {
      resultBox.classList.add('fail');
      resultBox.textContent = 'Не выбрана папка с XML.';
      return;
    }
    const res = await window.api.validateBulk(payload);
    renderBulkResult(res);
  } else {
    // Одиночный режим
    const payload = {
      xsdMain: xsdMainInput.value || null,
      xsdImported: skipImportedCheckbox.checked ? null : (xsdImportedInput.value || null),
      xmlFile: xmlInput.value || null,
      processContents: skipImportedCheckbox.checked ? 'skip' : processContentsSelect.value,
      skipImported: skipImportedCheckbox.checked
    };
    const res = await window.api.validate(payload);
    if (res.ok) {
      resultBox.classList.add('ok');
      resultBox.textContent = 'XML валиден по указанным схемам.';
    } else {
      resultBox.classList.add('fail');
      resultBox.textContent =
        'Найдены ошибки (' + res.errors.length + '):\n\n' + res.errors.join('\n');
    }
  }
});

// --- Экранирование HTML ---
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// --- Отрисовка результата массовой проверки ---
function renderBulkResult(res) {
  if (!res.ok) {
    resultBox.classList.add('fail');
    resultBox.textContent = 'Ошибка: ' + (res.errors || []).join('\n');
    return;
  }

  const { files } = res;
  const passed = files.filter(f => f.errors.length === 0);
  const failed = files.filter(f => f.errors.length > 0);

  resultBox.classList.add(failed.length === 0 ? 'ok' : 'fail');

  const parts = [];

  // Сводка
  parts.push(
    `<div class="bulk-summary">` +
      `<div>Всего XML: ${files.length}</div>` +
      `<div>Успешно: ${passed.length}</div>` +
      `<div>С ошибками: ${failed.length}</div>` +
    `</div>`
  );

  // Успешные файлы сверху
  parts.push(`<div class="bulk-block">`);
  if (passed.length > 0) {
    parts.push(`<div class="bulk-title">Успешно прошедшие валидацию:</div>`);
    for (const f of passed) {
      parts.push(
        `<div class="file-line"><span class="file-ok">OK</span>   ${escapeHtml(f.xmlFile)}  ` +
        `<span class="file-xsd">(XSD: ${escapeHtml(f.xsdFile || 'не найден')})</span></div>`
      );
    }
  } else {
    parts.push(`<div class="bulk-title">Успешно прошедших валидацию файлов нет.</div>`);
  }
  parts.push(`</div>`);

  // Разделитель по всей ширине с отступами
  parts.push(`<hr class="divider" />`);

  // Файлы с ошибками
  parts.push(`<div class="bulk-block">`);
  if (failed.length > 0) {
    parts.push(`<div class="bulk-title">Файлы с ошибками:</div>`);
    for (const f of failed) {
      parts.push(
        `<div class="file-line"><span class="file-fail">FAIL</span> ${escapeHtml(f.xmlFile)}  ` +
        `<span class="file-xsd">(XSD: ${escapeHtml(f.xsdFile || 'не найден')})</span></div>`
      );
      for (const e of f.errors) {
        parts.push(`<div class="err-line">${escapeHtml(e)}</div>`);
      }
    }
  } else {
    parts.push(`<div class="bulk-title">Файлов с ошибками нет.</div>`);
  }
  parts.push(`</div>`);

  resultBox.innerHTML = parts.join('');
}