import type { ComponentType, ReactNode, ButtonHTMLAttributes } from 'react'
import { API_BASE as BASE } from '../shared/contracts.mjs'

export { BASE }

type ModalProps = {
  open: boolean
  className?: string
  contentClassName?: string
  tone?: string
  title: ReactNode
  description?: ReactNode
  closeLabel: string
  onClose: () => void
  children?: ReactNode
  footer?: ReactNode
}
interface HostRequire {
  (id: 'react'): typeof import('react')
  (id: 'react-dom'): typeof import('react-dom')
  (id: '@deepseek-ai/dsh-client-ui-primitives/client'): {
    Modal: ComponentType<ModalProps>
    Button: ComponentType<ButtonHTMLAttributes<HTMLButtonElement> & { variant: string }>
  }
}

declare const hostRequire: HostRequire
export const React = hostRequire('react')
export const h = React.createElement
export const { Modal, Button } = hostRequire('@deepseek-ai/dsh-client-ui-primitives/client')
export const ReactDOM = (() => {
  try {
    return hostRequire('react-dom')
  } catch {
    return null
  }
})()

export const ROUTE = BASE + '/config'
export { errorMessage } from '../shared/contracts.mjs'
declare module 'react' {
  interface CSSProperties {
    [name: `--${string}`]: string | number
  }
}
