import { siGithub, siInstagram, siTiktok, siX, siYoutube } from 'simple-icons'

export const AUTHOR = {
  name: 'Jyrone Parker',
  url: 'https://www.jyroneparker.com',
}

export interface SocialLink {
  name: string
  handle: string
  url: string
  /** simple-icons SVG path (24×24 viewBox); undefined = use a generic globe icon. */
  path?: string
  color: string
}

export const SOCIALS: SocialLink[] = [
  { name: 'YouTube', handle: '@jyroneparker', url: 'https://youtube.com/c/jyroneparker', path: siYoutube.path, color: `#${siYoutube.hex}` },
  { name: 'TikTok', handle: '@jyroneparker', url: 'https://www.tiktok.com/@jyroneparker', path: siTiktok.path, color: `#${siTiktok.hex}` },
  { name: 'Instagram', handle: '@mastashake08', url: 'https://instagram.com/mastashake08', path: siInstagram.path, color: `#${siInstagram.hex}` },
  { name: 'X', handle: '@mastashake08', url: 'https://x.com/mastashake08', path: siX.path, color: `#${siX.hex}` },
  { name: 'GitHub', handle: 'mastashake08', url: 'https://github.com/mastashake08', path: siGithub.path, color: `#${siGithub.hex}` },
]
