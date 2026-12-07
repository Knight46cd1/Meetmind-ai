const INLINE_LIMIT_BYTES = 15 * 1024 * 1024; // 15 MB

const MEETING_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: {
      type: 'STRING',
      description: 'Tiêu đề ngắn gọn, súc tích của cuộc họp'
    },
    executive_summary: {
      type: 'STRING',
      description: 'Đoạn văn tóm tắt tổng quan nội dung và mục tiêu chính của cuộc họp (3-5 câu)'
    },
    speakers: {
      type: 'ARRAY',
      description: 'Danh sách tất cả những người nói phân biệt được trong cuộc họp',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'ID duy nhất, ví dụ: spk_1, spk_2' },
          label: { type: 'STRING', description: 'Tên người nói (nếu tự giới thiệu/được gọi tên) hoặc Người nói 1, Người nói 2...' },
          role_hint: { type: 'STRING', description: 'Gợi ý vai trò hoặc đặc điểm giọng nói (ví dụ: Chủ trì, Kỹ thuật, Giọng nam)' }
        },
        required: ['id', 'label', 'role_hint']
      }
    },
    topics: {
      type: 'ARRAY',
      description: 'Phân chia cuộc họp theo từng chủ đề / nội dung thảo luận theo trình tự thời gian',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING', description: 'Tên chủ đề / nội dung họp' },
          time_range: { type: 'STRING', description: 'Khoảng thời gian, ví dụ: 00:00 - 05:30' },
          summary: { type: 'STRING', description: 'Tóm tắt nội dung thảo luận trong chủ đề này' },
          key_points: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Các ý chính được nêu ra'
          },
          decisions: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Các kết luận hoặc quyết định đã chốt trong chủ đề này (nếu có)'
          }
        },
        required: ['title', 'time_range', 'summary', 'key_points', 'decisions']
      }
    },
    action_items: {
      type: 'ARRAY',
      description: 'Danh sách các đầu việc cần thực hiện sau cuộc họp',
      items: {
        type: 'OBJECT',
        properties: {
          task: { type: 'STRING', description: 'Mô tả công việc cần làm' },
          assignee_speaker_id: { type: 'STRING', description: 'ID người phụ trách trong danh sách speakers hoặc empty nếu chưa rõ' },
          assignee_name: { type: 'STRING', description: 'Tên người phụ trách hoặc Chưa phân công' },
          deadline: { type: 'STRING', description: 'Thời hạn hoàn thành nếu được nhắc đến, hoặc Chưa xác định' }
        },
        required: ['task', 'assignee_speaker_id', 'assignee_name', 'deadline']
      }
    },
    transcript: {
      type: 'ARRAY',
      description: 'Bản chép lời chi tiết từng lượt phát biểu, phân biệt rõ từng người nói và gắn với chỉ số chủ đề (topic_index)',
      items: {
        type: 'OBJECT',
        properties: {
          timestamp: { type: 'STRING', description: 'Mốc thời gian bắt đầu câu nói dạng MM:SS hoặc HH:MM:SS' },
          speaker_id: { type: 'STRING', description: 'ID của người nói khớp với danh sách speakers' },
          topic_index: { type: 'INTEGER', description: 'Chỉ số 0-based của chủ đề trong mảng topics' },
          text: { type: 'STRING', description: 'Nội dung lời nói chính xác, mạch lạc, đúng chính tả' }
        },
        required: ['timestamp', 'speaker_id', 'topic_index', 'text']
      }
    }
  },
  required: ['title', 'executive_summary', 'speakers', 'topics', 'action_items', 'transcript']
};

export async function analyzeMeetingAudio({
  apiKey,
  model,
  audioBlob,
  mimeType,
  meetingTitle,
  language,
  speakerHints,
  bookmarks = [],
  onProgress
}) {
  if (!apiKey) {
    throw new Error('Vui lòng nhập Gemini API Key trong phần Cài đặt trước khi tổng hợp.');
  }

  const cleanMime = normalizeMimeType(mimeType || audioBlob.type || 'audio/webm');
  let audioPart;

  if (audioBlob.size <= INLINE_LIMIT_BYTES) {
    onProgress?.(25, 'Đang mã hóa âm thanh...');
    const base64Data = await blobToBase64(audioBlob);
    audioPart = {
      inlineData: {
        mimeType: cleanMime,
        data: base64Data
      }
    };
  } else {
    onProgress?.(15, 'File lớn hơn 15MB — Đang tải lên Gemini Files API...');
    const fileUri = await uploadToGeminiFilesAPI(apiKey, audioBlob, cleanMime, onProgress);
    audioPart = {
      fileData: {
        mimeType: cleanMime,
        fileUri
      }
    };
  }

  onProgress?.(60, `Gemini (${model}) đang nghe và phân tích cuộc họp...`);

  const prompt = buildPrompt({ meetingTitle, language, speakerHints, bookmarks });

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            audioPart,
            { text: prompt }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: MEETING_RESPONSE_SCHEMA
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    let msg = `Lỗi Gemini API (${response.status})`;
    try {
      const errJson = JSON.parse(errText);
      msg = errJson?.error?.message || msg;
    } catch { /* ignore */ }
    throw new Error(msg);
  }

  onProgress?.(90, 'Đang hoàn thiện biên bản cuộc họp...');
  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawText) {
    throw new Error('Gemini không trả về nội dung. Vui lòng thử lại hoặc kiểm tra file âm thanh.');
  }

  const parsed = JSON.parse(rawText);
  onProgress?.(100, 'Hoàn tất!');
  return parsed;
}

function buildPrompt({ meetingTitle, language, speakerHints, bookmarks }) {
  const langMap = {
    vi: 'Tiếng Việt',
    'vi-en': 'Song ngữ Việt - Anh (giữ nguyên các thuật ngữ chuyên ngành tiếng Anh nếu người nói dùng)',
    en: 'Tiếng Anh (English)',
    auto: 'Ngôn ngữ gốc trong file âm thanh'
  };

  const parts = [
    'Bạn là trợ lý thư ký cuộc họp chuyên nghiệp. Hãy nghe thật kỹ toàn bộ file âm thanh cuộc họp này và thực hiện chính xác các yêu cầu sau:',
    `1. Ngôn ngữ đầu ra: ${langMap[language] || 'Tiếng Việt'}.`,
    '2. Phân biệt người nói (Speaker Diarization): Nhận diện từng giọng nói khác nhau, gán ID nhất quán (spk_1, spk_2...). Nếu trong cuộc họp có xưng tên hoặc có danh sách gợi ý bên dưới khớp với ngữ cảnh, hãy dùng tên thật; nếu không rõ, đặt tên "Người nói 1", "Người nói 2"... kèm gợi ý vai trò.',
    '3. Phân chia theo từng nội dung họp (Topic Segmentation): Chia cuộc họp thành các chủ đề/nội dung rõ ràng theo trình tự thời gian, có tóm tắt, các ý chính và quyết định đã chốt.',
    '4. Chép lời chi tiết (Transcript): Ghi lại đầy đủ lời nói theo từng lượt phát biểu kèm mốc thời gian (MM:SS) chính xác, gắn đúng speaker_id và topic_index.',
    '5. Trích xuất Action Items: Liệt kê các công việc cần làm, người phụ trách và thời hạn (nếu có).'
  ];

  if (meetingTitle) {
    parts.push(`- Tên cuộc họp do người dùng cung cấp: "${meetingTitle}"`);
  }
  if (speakerHints) {
    parts.push(`- Danh sách người tham gia dự kiến (gợi ý để khớp tên): ${speakerHints}`);
  }
  if (bookmarks.length > 0) {
    const bmText = bookmarks.map((b) => `${b.time} (${b.label})`).join(', ');
    parts.push(`- Các mốc thời gian người dùng đã đánh dấu quan trọng cần đặc biệt chú ý trong tóm tắt: ${bmText}`);
  }

  return parts.join('\n');
}

function normalizeMimeType(mime) {
  // Strip codecs parameter e.g. "audio/webm;codecs=opus" -> "audio/webm"
  return mime.split(';')[0].trim() || 'audio/webm';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      const base64 = result.split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function uploadToGeminiFilesAPI(apiKey, blob, mimeType, onProgress) {
  const startUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`;
  const startRes = await fetch(startUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      file: { display_name: `meeting_${Date.now()}` }
    })
  });

  if (!startRes.ok) {
    throw new Error(`Không thể khởi tạo upload file lên Gemini (${startRes.status})`);
  }

  const uploadUrl = startRes.headers.get('X-Goog-Upload-URL');
  if (!uploadUrl) {
    throw new Error('Không nhận được URL upload từ Gemini Files API.');
  }

  onProgress?.(35, 'Đang truyền dữ liệu âm thanh lên Google AI...');
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(blob.size),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize'
    },
    body: blob
  });

  if (!uploadRes.ok) {
    throw new Error(`Upload âm thanh thất bại (${uploadRes.status})`);
  }

  const fileInfo = await uploadRes.json();
  const fileObj = fileInfo.file;
  if (!fileObj?.uri || !fileObj?.name) {
    throw new Error('Phản hồi từ Gemini Files API không hợp lệ.');
  }

  // Poll until ACTIVE
  onProgress?.(50, 'Đang chờ Gemini xử lý file âm thanh...');
  let state = fileObj.state;
  let attempts = 0;
  while (state === 'PROCESSING' && attempts < 40) {
    await new Promise((r) => setTimeout(r, 2000));
    const checkRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileObj.name}?key=${encodeURIComponent(apiKey)}`
    );
    if (checkRes.ok) {
      const checkJson = await checkRes.json();
      state = checkJson.state;
    }
    attempts++;
  }

  if (state === 'FAILED') {
    throw new Error('Gemini không thể xử lý file âm thanh này.');
  }

  return fileObj.uri;
}
