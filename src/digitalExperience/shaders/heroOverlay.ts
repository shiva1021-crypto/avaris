// Screen-space equivalent of the destination environment vignette, hero overlay and content seam.
// The destination still uses its CSS layers. This is for WebGL-only views.
export const studioHeroOverlayGlsl = `
  uniform vec4 uStudioHeroOverlay;

  vec3 applyStudioHeroOverlay(vec3 color, vec2 uv) {
    if (uStudioHeroOverlay.x <= 0.0) return color;

    float screenY = (1.0 - uv.y) * uStudioHeroOverlay.y;
    float y = screenY / uStudioHeroOverlay.z;
    // .digital-environment retains its ::after vignette when canvas-ready.
    float edge = length(vec2((uv.x - 0.5) / 0.5, (y - 0.44) / 0.56)) / sqrt(2.0);
    vec4 dark = vec4(vec3(3.0, 4.0, 6.0) / 255.0 * 0.56, 0.56);
    vec4 ink = vec4(vec3(3.0, 4.0, 5.0) / 255.0, 1.0);
    vec4 vignetteLayer = edge < 0.66 ? dark * clamp((edge - 0.24) / 0.42, 0.0, 1.0)
      : mix(dark, ink, clamp((edge - 0.66) / 0.34, 0.0, 1.0));
    color = color * (1.0 - vignetteLayer.a) + vignetteLayer.rgb;
    float reducedMotion = uStudioHeroOverlay.w;
    float overlayY = y - mix(0.08, 0.0, reducedMotion);
    if (overlayY >= 0.0 && overlayY <= 1.0) {
      vec3 base = color;
      float a = overlayY < 0.54 ? 0.03 * clamp((overlayY - 0.44) / 0.10, 0.0, 1.0)
        : overlayY < 0.72 ? mix(0.03, 0.20, (overlayY - 0.54) / 0.18)
        : overlayY < 0.91 ? mix(0.20, 0.45, (overlayY - 0.72) / 0.19)
        : mix(0.45, 0.70, (overlayY - 0.91) / 0.09);
      color = mix(color, vec3(8.0 / 255.0), a);
      float vignette = length(vec2((uv.x - 0.5) / 0.5, (overlayY - 0.44) / 0.56)) / sqrt(2.0);
      float vignetteAlpha = vignette < 0.72 ? 0.22 * clamp((vignette - 0.34) / 0.38, 0.0, 1.0)
        : mix(0.22, 0.66, clamp((vignette - 0.72) / 0.28, 0.0, 1.0));
      color = mix(color, vec3(3.0, 4.0, 6.0) / 255.0, vignetteAlpha);
      float glow = length(vec2((uv.x - 0.5) / 0.52, (overlayY - 0.76) / 0.32));
      vec4 cool = vec4(vec3(205.0, 210.0, 215.0) / 255.0 * 0.14, 0.14);
      vec4 dim = vec4(vec3(165.0, 170.0, 175.0) / 255.0 * 0.045, 0.045);
      vec4 light = glow < 0.38 ? mix(cool, dim, glow / 0.38) : dim * clamp((0.78 - glow) / 0.40, 0.0, 1.0);
      color = mix(base, color * (1.0 - light.a) + light.rgb, mix(0.08, 1.0, reducedMotion));
    }

    float seam = clamp((screenY - (uStudioHeroOverlay.z - uStudioHeroOverlay.x)) / uStudioHeroOverlay.x, 0.0, 1.0);
    float opacity = seam < 0.36 ? 0.22 * seam / 0.36
      : seam < 0.74 ? mix(0.22, 0.72, (seam - 0.36) / 0.38)
      : mix(0.72, 1.0, (seam - 0.74) / 0.26);
    return mix(color, vec3(8.0 / 255.0), opacity);
  }
`;
