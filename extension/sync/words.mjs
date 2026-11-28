const languageKey = 'twitaku-sync-language';
const names = {'ja': '日本語', 'en': 'English', 'zh-CN': '简体中文', 'ko': '한국어'};
const preferred = localStorage.getItem(languageKey);
const automatic = navigator.languages?.map(value => value.split('-')[0]).find(value => ['ja', 'en', 'zh', 'ko'].includes(value));
export const language = Object.hasOwn(names, preferred) ? preferred : automatic === 'zh' ? 'zh-CN' : (automatic || 'ja');

const copy = {
  ja: {
    priority: 'スマホで優先', pinOn: 'スマホの優先対象にしました。', pinOff: 'スマホの優先対象から外しました。',
    description: 'スマホでは同期済みの投稿を読めます。保存・分類・メモの編集はPCで行います。',
    incomplete: '同期データがそろいませんでした。少し待ってから更新してください。',
    waiting: 'PC側で「スマホ同期」を開始してください。',
    windowCount: (n, total) => `スマホで見られる投稿 ${n}件（PCの保存一覧 ${total}件）`,
    lastSync: date => `PCの最終同期 ${date}`,
    legacy: date => `更新前の同期データを表示中（${date}）。PCのツイ拓を更新して同期してください。`,
    usage: (n, total, bytes, pins) => `${n}/${total}件 · ${(bytes / 1048576).toFixed(2)} MiB · 優先 ${pins}/200件`,
    provenance: '制作で使ったプロンプト', origin: 'ChatGPTとのやりとり。実装はCodex。',
    user: '本人の発言（原文・抜粋）', answer: 'ChatGPTの回答（要約）',
    summary: '投稿はPCのSQLiteに残し続け、スマホ用のFirebaseには新しい投稿とPCで優先指定した投稿を上限まで置く。容量の見積もりは仮定を置いた例なので、実装前に保存庫を測って上限を決める。',
  },
  en: {
    priority: 'Prioritize on phone', pinOn: 'Added to phone sync priorities.', pinOff: 'Removed from phone sync priorities.',
    description: 'Read synced posts on your phone. Use your PC to save posts, organize folders, and edit notes.',
    incomplete: 'Some sync data is missing. Wait a moment and refresh.',
    waiting: 'Start phone sync in Twitaku on your PC.',
    windowCount: (n, total) => `${n} posts on this phone (${total} in the PC library)`,
    lastSync: date => `Last PC sync: ${date}`,
    legacy: date => `Showing a copy from ${date}. Update Twitaku on your PC and sync again.`,
    usage: (n, total, bytes, pins) => `${n}/${total} posts · ${(bytes / 1048576).toFixed(2)} MiB · ${pins}/200 prioritized`,
    provenance: 'Prompts used in development', origin: 'Conversation with ChatGPT. Implemented with Codex.',
    user: 'User prompts (excerpts, original Japanese)', answer: 'ChatGPT’s answer (summary)',
    summary: 'Keep the archive in SQLite on the PC. Store a bounded copy in Firebase for the phone, covering recent posts and posts prioritized on the PC. The estimates used example assumptions, so measure the archive before setting a limit.',
  },
  'zh-CN': {
    priority: '手机优先同步', pinOn: '已设为手机优先同步。', pinOff: '已取消手机优先同步。',
    description: '手机可查看已同步的帖子。保存帖子、管理分类和编辑备忘请在电脑上操作。',
    incomplete: '同步数据不完整，请稍后刷新。',
    waiting: '请先在电脑端开启手机同步。',
    windowCount: (n, total) => `手机可查看 ${n} 条（电脑端共 ${total} 条）`,
    lastSync: date => `电脑上次同步：${date}`,
    legacy: date => `正在显示旧版同步数据（${date}）。请更新电脑端并重新同步。`,
    usage: (n, total, bytes, pins) => `${n}/${total} 条 · ${(bytes / 1048576).toFixed(2)} MiB · 优先 ${pins}/200 条`,
    provenance: '开发中使用的提示词', origin: '与 ChatGPT 的对话。由 Codex 实现。',
    user: '用户发言（日语原文节选）', answer: 'ChatGPT 的回答（摘要）',
    summary: '电脑端 SQLite 保留完整档案。Firebase 只为手机保留限量副本，包含近期帖子和在电脑上指定优先同步的帖子。容量估算基于示例假设，设定上限前先测量实际档案。',
  },
  ko: {
    priority: '휴대폰 우선 동기화', pinOn: '휴대폰 우선 동기화에 추가했습니다.', pinOff: '휴대폰 우선 동기화에서 제외했습니다.',
    description: '휴대폰에서는 동기화된 게시물을 볼 수 있습니다. 저장, 폴더 정리, 메모 수정은 PC에서 합니다.',
    incomplete: '동기화 데이터가 일부 누락되었습니다. 잠시 후 새로고침하세요.',
    waiting: 'PC에서 휴대폰 동기화를 시작하세요.',
    windowCount: (n, total) => `휴대폰 ${n}개 (PC 보관함 ${total}개)`,
    lastSync: date => `마지막 PC 동기화: ${date}`,
    legacy: date => `이전 동기화 데이터 표시 중 (${date}). PC 버전을 업데이트한 뒤 다시 동기화하세요.`,
    usage: (n, total, bytes, pins) => `${n}/${total}개 · ${(bytes / 1048576).toFixed(2)} MiB · 우선 ${pins}/200개`,
    provenance: '개발에 사용한 프롬프트', origin: 'ChatGPT와의 대화. Codex로 구현.',
    user: '사용자 발언 (일본어 원문 발췌)', answer: 'ChatGPT 답변 (요약)',
    summary: 'PC의 SQLite에 전체 보관함을 유지합니다. Firebase에는 최근 게시물과 PC에서 우선 지정한 게시물의 제한된 복사본만 저장합니다. 용량 예측은 가정에 따른 예시이므로 실제 보관함을 측정한 뒤 상한을 정합니다.',
  },
};
export const words = copy[language];

export function localePicker(select, changed) {
  for (const [value, label] of Object.entries(names)) select.add(new Option(label, value));
  select.value = language;
  select.addEventListener('change', () => {
    localStorage.setItem(languageKey, select.value);
    changed();
  });
}
