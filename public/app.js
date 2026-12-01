// Ask before irreversible buttons (for example "Cancel plan").
document.addEventListener("click", e => {
  const b = e.target.closest("[data-confirm]");
  if (b && !window.confirm(b.dataset.confirm)) e.preventDefault();
});
// Prevent a second submit while the first is on its way (double-click).
document.addEventListener("submit", e => {
  const f = e.target;
  if (f.dataset.sending) { e.preventDefault(); return; }
  f.dataset.sending = "1";
  setTimeout(() => { delete f.dataset.sending; }, 5000);
});
