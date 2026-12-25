import { tr } from './i18n'

export interface Pick {
  repo: string
  name: string
  about: string
}

/** 推荐的写作 Skill。 */
export const picks = (): Pick[] => [
  { repo: 'zlab-princeton-internal/writing-guide', name: 'writing-guide', about: tr('How to write a paper, from Zhuang Liu’s lab at Princeton', '普林斯顿刘壮组的论文写作指南', '普林斯頓劉壯團隊的論文寫作指南') },
  { repo: 'blader/humanizer', name: 'humanizer', about: tr('Takes the AI tone out of English prose', '去掉英文里的 AI 腔', '去除英文裡的 AI 腔') },
  { repo: 'op7418/Humanizer-zh', name: 'humanizer-zh', about: tr('The same for Chinese', '去掉中文里的 AI 腔', '去除中文裡的 AI 腔') },
  { repo: 'AIScientists-Dev/academic-humanizer', name: 'academic-humanizer', about: tr('The same for papers and grant proposals', '去掉论文和基金申请里的 AI 腔', '去除論文和基金申請裡的 AI 腔') },
  { repo: 'Master-cai/Research-Paper-Writing-Skills', name: 'research-paper-writing', about: tr('Section-by-section advice for ML papers', '机器学习论文各部分的写法', '機器學習論文各部分的寫法') },
  { repo: 'Adkid-Zephyr/anti-defensive-writing-Skill', name: 'anti-defensive-writing', about: tr('Cuts hedging and self-doubt', '减少防御性写作', '減少防禦性寫作') }
]
