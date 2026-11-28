const header = document.querySelector('.archive-header');
if (header) {
  const measure = () => {
    document.documentElement.style.setProperty('--archive-header-height', `${header.offsetHeight}px`);
  };
  measure();
  new ResizeObserver(measure).observe(header);
}
