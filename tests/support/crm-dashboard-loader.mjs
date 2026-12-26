const stub = new URL("./crm-dashboard-ui.mjs", import.meta.url).href;
const children = /^\.\/(contact-dialog|contacts-table|dashboard-sidebar|delete-dialog|status-dialog|timeline-browser|report-banner)$/;

export async function resolve(specifier, context, next) {
  if (specifier === "@brightweblabs/app-shell" || children.test(specifier)) return { url: stub, shortCircuit: true };
  return next(specifier, context);
}
