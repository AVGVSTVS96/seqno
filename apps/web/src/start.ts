if (
  window.showDirectoryPicker !== undefined &&
  window.SharedWorker !== undefined &&
  navigator.storage?.getDirectory !== undefined &&
  navigator.locks?.request !== undefined
) {
  await import("./main.tsx")
} else {
  document.querySelector("#unsupported")?.removeAttribute("hidden")
}
