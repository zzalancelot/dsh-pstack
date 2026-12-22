import { splitRoute as split } from '../../shared/models.mjs'
import type { Settings, Draft } from './types'

export function modelCatalogue(state: Settings, draft: Draft) {
  const catalogue = Array.isArray(state.catalogue) ? state.catalogue : []
  const discoveryErrors = state.discoveryErrors ?? []
  const annotations = state.annotations ?? {}
  const names = new Map<string, Set<string>>()
  const namedRoutes = [
    ...(state.routes ?? []),
    ...catalogue.flatMap((entry) => entry.models.map((model) => `${entry.provider}/${model}`)),
    ...Object.values(draft.models),
    ...Object.values(state.config?.additionalModels ?? {}),
    ...Object.values(draft.pools),
  ]
  for (const value of namedRoutes) {
    for (const part of String(value).split(',')) {
      const route = part.trim().split('@')[0] ?? ''
      if (route.startsWith('cli:') || !route.includes('/')) continue
      const model = route.slice(route.indexOf('/') + 1)
      if (!names.has(model)) names.set(model, new Set())
      names.get(model)?.add(route)
    }
  }
  const modelLabel = (route: string) => {
    if (route.startsWith('cli:') || !route.includes('/')) return route
    const model = route.slice(route.indexOf('/') + 1)
    return (names.get(model)?.size ?? 0) > 1 ? route : model
  }
  const discovered =
    catalogue.length > 0
      ? catalogue.map((entry) => entry.provider).sort()
      : [...new Set((state.routes ?? []).map((route) => split(route)[0]))].sort()
  const disabled = new Set(draft.disabledProviders)
  const channels = [...new Set([
    ...discovered,
    ...discoveryErrors.map(error => error.provider).filter(provider => provider !== '*'),
    ...disabled,
    ...[...names.values()].flatMap(routes => [...routes].map(route => split(route)[0])),
    ...(draft.verificationModel ? [split(draft.verificationModel)[0]] : []),
  ])].filter(Boolean).sort()
  const providers = discovered.filter(provider => !disabled.has(provider))
  const modelsOf = (provider?: string) => {
    const hit = catalogue.find((entry) => entry.provider === provider)
    const models =
      hit === undefined
        ? (state.routes ?? []).filter((route) => split(route)[0] === provider).map((route) => split(route)[1])
        : hit.models
    return models
  }

  const nativeRoutes = [
    ...new Set(providers.flatMap((provider) => modelsOf(provider).map((model) => provider + '/' + model))),
  ]

  return { channels, annotations, discoveryErrors, modelLabel, modelsOf, nativeRoutes, providers }
}
export type Catalogue = ReturnType<typeof modelCatalogue>
