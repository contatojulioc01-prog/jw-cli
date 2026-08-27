class ProgressBar {
  constructor(label, options = {}) {
    this.label = label;
    this.stream = options.stream || process.stderr;
    this.enabled = options.enabled === undefined
      ? Boolean(this.stream.isTTY) && !process.env.CI
      : options.enabled;
    this.width = options.width || 24;
    this.total = 0;
    this.current = 0;
    this.started = false;
    this.lastLength = 0;
  }

  start(total) {
    this.total = Math.max(0, Number(total) || 0);
    this.current = 0;
    this.started = true;
    this.render();
  }

  update(current) {
    if (!this.started) return;
    this.current = Math.min(this.total, Math.max(0, Number(current) || 0));
    this.render();
  }

  render() {
    if (!this.enabled) return;
    const ratio = this.total === 0 ? 1 : this.current / this.total;
    const filled = Math.round(this.width * ratio);
    const percent = Math.round(ratio * 100);
    const text = `${this.label} [${'#'.repeat(filled)}${'-'.repeat(this.width - filled)}] ${percent}% (${this.current}/${this.total})`;
    this.stream.write(`\r${text}${' '.repeat(Math.max(0, this.lastLength - text.length))}`);
    this.lastLength = text.length;
  }

  finish() {
    if (!this.started) return;
    this.current = this.total;
    this.render();
    if (this.enabled) this.stream.write('\n');
    this.started = false;
  }

  stop() {
    if (!this.started) return;
    if (this.enabled) this.stream.write('\n');
    this.started = false;
  }
}

module.exports = { ProgressBar };
