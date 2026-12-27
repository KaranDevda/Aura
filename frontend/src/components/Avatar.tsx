import type { Agent, AgentConfig } from '../lib/types'
import { cx } from './ui'

/** The saved values keep their original names, so existing agents keep their choice. */
export const AVATAR: Record<AgentConfig['avatar'], { label: string; paint: string }> = {
  cyan: { label: 'Violet', paint: 'bg-[linear-gradient(140deg,#c9c1ff,#7d72ec)] text-white' },
  mint: { label: 'Mint', paint: 'bg-[linear-gradient(140deg,#e3f8ef,#a9e2cb)] text-[#14583f]' },
  amber: { label: 'Apricot', paint: 'bg-[linear-gradient(140deg,#fff1da,#ffcf96)] text-[#754608]' },
  ivory: { label: 'Sky', paint: 'bg-[linear-gradient(140deg,#eaf3ff,#afcffa)] text-[#234e88]' },
}
const SIZE = { small: 'size-9 rounded-[11px] text-[14px]', large: 'size-13 rounded-2xl text-[20px]', huge: 'size-20 rounded-[24px] text-[31px]' }

export const AgentAvatar = ({ agent, size = 'small' }: { agent: Pick<Agent, 'name' | 'active'> & { config: Pick<AgentConfig, 'avatar'> }; size?: keyof typeof SIZE }) => (
  <span aria-hidden className={cx('grid shrink-0 place-items-center font-semibold', SIZE[size], (AVATAR[agent.config.avatar] ?? AVATAR.cyan).paint, !agent.active && 'opacity-45 grayscale')}>{agent.name.trim().charAt(0).toUpperCase() || '?'}</span>
)

const TINTS = ['bg-accent-soft text-action-deep', 'bg-mint text-mint-ink', 'bg-blue text-blue-ink', 'bg-warn text-warn-ink']
/** Initials of a customer. The colour depends only on the name. */
export function Person({ name }: { name: string }) {
  const tint = TINTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TINTS.length]
  return <span aria-hidden className={cx('grid size-9 shrink-0 place-items-center rounded-full text-[12.5px] font-semibold', name ? tint : 'bg-sunk text-fine')}>{name ? name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() : '?'}</span>
}
