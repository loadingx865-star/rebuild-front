/** 仅缩小放不下的料卷编号，按实际字形宽度兼容32位数字及混合字母编号。 */
export function fitMaterialDeductionReelNumbers(root: HTMLElement): void {
  const labels = root.querySelectorAll<HTMLElement>('.reel-no > .reel-number-text, .next-reel-no > .reel-number-text')
  // 先恢复基础字号，确保编号变短、列变宽或行高改变后能重新放大。
  labels.forEach((label) => label.style.removeProperty('font-size'))
  const sizes = Array.from(labels, (label) => {
    const cell = label.parentElement
    if (!cell) return { label, fontSize: null }
    const cellStyle = getComputedStyle(cell)
    const available = cell.clientWidth
      - (parseFloat(cellStyle.paddingLeft) || 0)
      - (parseFloat(cellStyle.paddingRight) || 0)
      - 2
    // scrollWidth / clientWidth 都是布局像素，不受大屏 transform 缩放影响。
    const required = label.scrollWidth
    const baseSize = parseFloat(getComputedStyle(label).fontSize)
    const fontSize = available > 0 && required > available && baseSize > 0
      ? Math.floor(baseSize * available / required * 10) / 10
      : null
    return { label, fontSize }
  })
  sizes.forEach(({ label, fontSize }) => {
    if (fontSize !== null) label.style.fontSize = `${fontSize}px`
  })
}
