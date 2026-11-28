import React from 'react';

export default function ImageGenerationReceipt({page}) {
  if (page?.imageSource === 'diagram') return <small>程序绘制</small>;
  const provider = {ark:'火山引擎',moma:'MoMA'}[page?.imageProvider];
  if (!provider) return null;
  return <small>{provider}{page.imageEndpointId && ' · '+page.imageEndpointId}</small>;
}
