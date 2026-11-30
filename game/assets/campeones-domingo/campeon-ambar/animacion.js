(() => {
  const width = 100, height = 166;
  const bounds = { x: 0, y: 0, w: width, h: height };
  function row(index, durations) {
    return durations.map((duration, i) => ({
      x: i * width, y: index * height, w: width, h: height, bounds, offset: [0, 0], duration,
    }));
  }
  window.SPRITE_DATA[window.DigibonkWorld.FINAL_BOSS_NAME] = {
    sheet: 'assets/campeones-domingo/campeon-ambar/campeon-animado.png',
    width, height, referenceHeight: 156 / height, pixelArt: true,
    actions: {
      idle: row(0, [0.24, 0.18, 0.16, 0.24, 0.18, 0.16]),
      run: row(1, [0.10, 0.10, 0.12, 0.10, 0.10, 0.12]),
      attack: row(2, [0.07, 0.08, 0.10, 0.09, 0.10, 0.11]),
      hit: row(3, [0.06, 0.06, 0.06, 0.06, 0.06, 0.06]),
    },
  };
})();
