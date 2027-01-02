// Only replace the channel boundary. Each test window supplies its own subscription.
export function resolve(specifier, context, next) {
  if (specifier === "@brightweblabs/infra/realtime") {
    return { shortCircuit: true, url: import.meta.url };
  }
  return next(specifier, context);
}

export function subscribeToAppActivityEvents(options) {
  return window.subscribe(options);
}
