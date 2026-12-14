import React, { useEffect, useRef, useState } from 'react';
import { fileToParserPayload } from './file-ingest';
import './conversation-screenshot.css';

const accepted = /^(?:image\/(?:png|jpeg|webp))$/;
const limit = 4 * 1024 * 1024;
const defaultName = type => '截图.' + (type === 'image/jpeg' ? 'jpg' : type.split('/')[1]);

export function clipboardScreenshot(event) {
  return [...(event.clipboardData?.files || [])].find(entry => entry.type.startsWith('image/')) ||
    [...(event.clipboardData?.items || [])].find(entry => entry.kind === 'file' && entry.type.startsWith('image/'))?.getAsFile();
}

export function useConversationScreenshot(api) {
  const [image, setImage] = useState(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const cached = useRef(null);
  const running = useRef(false);
  const supported = typeof api?.readImageContent === 'function';

  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  function attach(file) {
    if (!file || running.current) return;
    setError('');
    if (!accepted.test(file.type) || file.size === 0 || file.size > limit) {
      setError('请选择 4 MB 以内的 PNG、JPEG 或 WebP 截图。');
      return;
    }
    cached.current = null;
    setImage({ file, url: URL.createObjectURL(file) });
  }

  function paste(event) {
    if (!supported) return;
    const file = clipboardScreenshot(event);
    if (file) {
      event.preventDefault();
      attach(file);
    }
  }

  function clear() {
    cached.current = null;
    setError('');
    setImage(null);
  }

  async function read(notebookId) {
    if (!image) return undefined;
    if (cached.current?.file === image.file) return cached.current.text;
    if (running.current) throw Error('正在识别这张截图，请稍候。');
    running.current = true;
    setReading(true);
    try {
      const payload = await fileToParserPayload(image.file);
      if (!payload.ok || !payload.base64) throw Error(payload.error || '截图读取失败，请重新粘贴。');
      const result = await api.readImageContent({ base64: payload.base64, filename: defaultName(image.file.type),
        notebookId, mode: 'conversation' });
      const text = result?.data?.text;
      if (!result?.success || !text?.trim()) throw Error(result?.error || '截图未能识别，请换一张清晰的截图后重试。');
      cached.current = { file: image.file, text };
      return text;
    } finally {
      running.current = false;
      setReading(false);
    }
  }

  const dropProps = supported ? {
    onDragOver(event) { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); },
    onDrop(event) {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.currentTarget.disabled) attach(event.dataTransfer.files[0]);
    }
  } : {};
  return { image, error, reading, supported, attach, paste, dropProps, clear, read };
}

export function ScreenshotAttachment({ screenshot, disabled }) {
  if (!screenshot.supported || (!screenshot.image && !screenshot.error && !screenshot.reading)) return null;
  return <div className="conversation-screenshot">
    {screenshot.image && <>
      <img src={screenshot.image.url} alt="待发送的截图" />
      <button type="button" disabled={disabled} onClick={screenshot.clear}>移除此图</button>
    </>}
    {screenshot.reading && <span role="status">正在识别截图…</span>}
    {screenshot.error && <span role="alert">{screenshot.error}</span>}
  </div>;
}

export function ScreenshotObservation({ text }) {
  if (!text) return null;
  return <details className="conversation-observation">
    <summary>查看截图识别结果（待核对）</summary>
    <pre>{text}</pre>
  </details>;
}
