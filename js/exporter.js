export function buildMarkdown(meeting) {
  const { analysis, createdAt } = meeting;
  const speakerMap = new Map(
    (analysis.speakers || []).map((s) => [s.id, s.label])
  );

  const lines = [];
  lines.push(`# ${analysis.title || 'Biên bản cuộc họp'}`);
  lines.push(`*Ngày họp: ${new Date(createdAt).toLocaleString('vi-VN')}*`);
  lines.push('');

  lines.push('## 1. Tóm tắt tổng quan');
  lines.push(analysis.executive_summary || '');
  lines.push('');

  if (analysis.speakers?.length) {
    lines.push('## 2. Thành phần tham gia');
    analysis.speakers.forEach((s) => {
      lines.push(`- **${s.label}**${s.role_hint ? ` (${s.role_hint})` : ''}`);
    });
    lines.push('');
  }

  if (analysis.topics?.length) {
    lines.push('## 3. Nội dung chi tiết theo chủ đề');
    analysis.topics.forEach((t, idx) => {
      lines.push(`### ${idx + 1}. ${t.title} (${t.time_range || ''})`);
      if (t.summary) lines.push(t.summary);
      if (t.key_points?.length) {
        lines.push('**Ý chính:**');
        t.key_points.forEach((kp) => lines.push(`- ${kp}`));
      }
      if (t.decisions?.length) {
        lines.push('**Quyết định đã chốt:**');
        t.decisions.forEach((d) => lines.push(`- [x] ${d}`));
      }
      lines.push('');
    });
  }

  if (analysis.action_items?.length) {
    lines.push('## 4. Đầu việc cần làm (Action Items)');
    lines.push('| Công việc | Người phụ trách | Thời hạn |');
    lines.push('| --- | --- | --- |');
    analysis.action_items.forEach((a) => {
      const assignee = (a.assignee_speaker_id && speakerMap.get(a.assignee_speaker_id)) || a.assignee_name || 'Chưa phân công';
      lines.push(`| ${a.task} | ${assignee} | ${a.deadline || 'Chưa xác định'} |`);
    });
    lines.push('');
  }

  if (analysis.transcript?.length) {
    lines.push('## 5. Bản chép lời chi tiết');
    analysis.transcript.forEach((u) => {
      const spk = speakerMap.get(u.speaker_id) || u.speaker_id || 'Người nói';
      lines.push(`- **[${u.timestamp}] ${spk}:** ${u.text}`);
    });
    lines.push('');
  }

  return lines.join('\n');
}

export function buildPlainText(meeting) {
  const { analysis, createdAt } = meeting;
  const speakerMap = new Map(
    (analysis.speakers || []).map((s) => [s.id, s.label])
  );

  const lines = [];
  lines.push(`${(analysis.title || 'BIÊN BẢN CUỘC HỌP').toUpperCase()}`);
  lines.push(`Ngày họp: ${new Date(createdAt).toLocaleString('vi-VN')}`);
  lines.push('='.repeat(50));
  lines.push('');
  lines.push('TÓM TẮT TỔNG QUAN:');
  lines.push(analysis.executive_summary || '');
  lines.push('');

  if (analysis.topics?.length) {
    lines.push('NỘI DUNG THEO CHỦ ĐỀ:');
    analysis.topics.forEach((t, idx) => {
      lines.push(`\n${idx + 1}. ${t.title} [${t.time_range || ''}]`);
      if (t.summary) lines.push(`   ${t.summary}`);
      t.key_points?.forEach((kp) => lines.push(`   - ${kp}`));
      t.decisions?.forEach((d) => lines.push(`   * Quyết định: ${d}`));
    });
    lines.push('');
  }

  if (analysis.action_items?.length) {
    lines.push('ĐẦU VIỆC CẦN LÀM:');
    analysis.action_items.forEach((a, idx) => {
      const assignee = (a.assignee_speaker_id && speakerMap.get(a.assignee_speaker_id)) || a.assignee_name || 'Chưa phân công';
      lines.push(`${idx + 1}. ${a.task} (Phụ trách: ${assignee} | Hạn: ${a.deadline || 'Chưa rõ'})`);
    });
    lines.push('');
  }

  if (analysis.transcript?.length) {
    lines.push('BẢN CHÉP LỜI CHI TIẾT:');
    analysis.transcript.forEach((u) => {
      const spk = speakerMap.get(u.speaker_id) || u.speaker_id;
      lines.push(`[${u.timestamp}] ${spk}: ${u.text}`);
    });
  }

  return lines.join('\n');
}

export function downloadFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
