const key = flow => `yuke:materials:${flow.notebookId}:${flow.id}`;

export function readMaterialLocation(flow) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key(flow)));
    if (value && Number.isSafeInteger(value.lesson) && value.lesson > 0 &&
        ['ppt','lecture','quiz','homework','video'].includes(value.stage) &&
        [null,'preview','edit','visual'].includes(value.entry)) return value;
  } catch { /* Tabs with disabled storage can still navigate. */ }
  return null;
}

export function rememberMaterialLocation(flow, value) {
  try { sessionStorage.setItem(key(flow), JSON.stringify(value)); } catch { /* optional tab history */ }
}
