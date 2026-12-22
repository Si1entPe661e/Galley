/** GitHub 上的一次发布中，应用更新需要的部分。 */
export interface Release {
  version: string
  page: string
  url: string
  size: number
  sha256: string
}

const parts = (v: string) => v.replace(/^v/, '').split('.').map(Number)

export function newer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

/** 读取 releases/latest；没有安装包或校验值时不算可用的更新。 */
export function parseRelease(json: any): Release | null {
  const version = /^v?(\d+\.\d+\.\d+)$/.exec(json?.tag_name ?? '')?.[1]
  const asset = version && json.assets?.find((a: any) => a.name === `Galley-${version}.dmg`)
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1]
  return version && sha256 ? { version, page: json.html_url, url: asset.browser_download_url, size: asset.size, sha256 } : null
}
