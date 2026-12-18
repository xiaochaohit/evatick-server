const logo = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#59d6ad"/><path d="M33 30a12 12 0 1 1 0-14L19 26" stroke="#07352c" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="m25 24 4 4 9-13" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
)

export function adminPageHead(title: string) {
  return `<title>${title} · evatick</title><link rel="icon" type="image/svg+xml" href="${logo}">`
}

export const adminBrand = `<img class="brand-mark" src="${logo}" width="34" height="34" alt=""><span>evatick 管理中心</span>`

export const adminBrandStyles = String.raw`
  .brand { display:flex; align-items:center; flex:none; gap:11px; color:#f2f8f5; text-decoration:none; font-size:16px; font-weight:700; line-height:1.35; white-space:nowrap; letter-spacing:-.02em; }
  .brand-mark { display:block; flex:none; }
`
