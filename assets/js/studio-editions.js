// All requirements remain readable when scripts are unavailable.
(() => {
  const picker = document.querySelector('[data-editions]');
  if (!picker) return;
  const panels = [...picker.querySelectorAll('article')];
  const controls = document.createElement('div');
  controls.className = 'edition-switch';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Show requirements by platform');
  const select = selected => {
    panels.forEach((panel, index) => { panel.hidden = selected !== -1 && selected !== index; });
    for (const button of controls.children) {
      button.setAttribute('aria-pressed', String(Number(button.value) === selected));
    }
  };
  const addFilter = (index, label) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.value = String(index);
    button.addEventListener('click', () => select(index));
    controls.append(button);
  };
  panels.forEach((panel, index) => addFilter(index, panel.dataset.device || panel.querySelector('h3').textContent));
  addFilter(-1, 'All');
  picker.prepend(controls);
  select(0);
})();
