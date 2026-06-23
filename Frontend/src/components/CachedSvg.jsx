import React, { memo, useEffect, useState } from 'react';
import Box from '@mui/material/Box';

// Module-level cache: src -> object URL or original src
const svgCache = new Map();

export function preloadSvgs(...srcs) {
  srcs.forEach((src) => {
    if (!src || svgCache.has(src)) return;
    
    const promise = fetch(src)
      .then((res) => res.blob())
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        svgCache.set(src, url);
        return url;
      })
      .catch(() => {
        svgCache.delete(src);
        return src;
      });
    
    svgCache.set(src, promise);
  });
}

const CachedSvg = memo(({ src, alt, sx, disableFade, onLoad, ...props }) => {
  const [resolvedSrc, setResolvedSrc] = useState(() => {
    if (src && src.startsWith('data:')) return src;
    const cached = svgCache.get(src);
    return typeof cached === 'string' ? cached : null;
  });

  useEffect(() => {
    if (!src || src.startsWith('data:')) return;

    const cached = svgCache.get(src);
    if (typeof cached === 'string') {
      setResolvedSrc(cached);
      return;
    }
    if (cached instanceof Promise) {
      let isMounted = true;
      cached.then((url) => {
        if (isMounted) setResolvedSrc(url);
      });
      return () => { isMounted = false; };
    }

    // Store the promise in svgCache immediately so StrictMode double-mount
    // or other concurrent instances share the same in-flight fetch.
    let isMounted = true;
    const promise = fetch(src)
      .then(response => response.blob())
      .then(blob => {
        const url = URL.createObjectURL(blob);
        svgCache.set(src, url);
        if (isMounted) setResolvedSrc(url);
        return url;
      })
      .catch(error => {
        console.error("Failed to load SVG:", error);
        svgCache.delete(src);
        return src;
      });
    svgCache.set(src, promise);

    return () => { isMounted = false; };
  }, [src]);

  return (
    <Box
      component={resolvedSrc ? "img" : "span"}
      src={resolvedSrc || undefined}
      alt={alt}
      sx={sx}
      onLoad={onLoad}
      {...props}
    />
  );
});

CachedSvg.displayName = 'CachedSvg';

export default CachedSvg;