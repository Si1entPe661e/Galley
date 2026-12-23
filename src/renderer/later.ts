/** 让出主线程：soon 的先继续，其余等界面空下来。 */
export const turn = (soon: boolean): Promise<void> => (globalThis as any).scheduler.postTask(() => {}, { priority: soon ? 'user-visible' : 'background' })

/** 依次处理一批，离眼前近的在前；近的处理完就先交出来，其余每隔一会儿交一次。 */
export async function gradually<T>(list: T[], distance: (x: T) => number, live: () => boolean, work: (x: T) => Promise<unknown>, flush: () => void, idle = false) {
  const order = list.map((x) => ({ x, d: distance(x) })).sort((a, b) => a.d - b.d)
  let at = performance.now()
  for (const [i, { x, d }] of order.entries()) {
    await work(x)
    if (!live()) return
    const turned = d <= 1 && !(order[i + 1]?.d <= 1)
    if (turned || i === order.length - 1 || performance.now() - at > 240) {
      flush()
      at = performance.now()
    }
    await turn(!idle && d <= 1)
    if (!live()) return
  }
}
