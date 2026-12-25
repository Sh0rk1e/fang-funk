/* ==========================================================================
   FANG & FUNK — Songs, Boss Track, Special Notes & PsychEngine JSON I/O
   Each note: { time, lane: 0..3, side, sustain, pitch?, noteType: 'normal'|'gold'|'mine' }
   ========================================================================== */

(function () {
  function buildSectionNotes(bpm, sectionIndex, oppPattern, playerPattern, diff) {
    const stepMs = (60000 / bpm) / 4;
    const baseMs = sectionIndex * 16 * stepMs;
    const notes = [];

    const addNotes = (list, side) => {
      list.forEach(([step, lane, sustainSteps = 0, pitch = null, noteType = 'normal']) => {
        if (diff === 'easy' && noteType === 'mine') return;
        if (diff === 'easy' && step % 2 === 1 && sustainSteps === 0) return;
        notes.push({
          time: Math.round(baseMs + step * stepMs),
          lane,
          side,
          sustain: Math.round(sustainSteps * stepMs),
          pitch,
          noteType: noteType || 'normal',
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
      });
    };

    addNotes(oppPattern, 'opp');
    addNotes(playerPattern, 'player');

    if (diff === 'hard') {
      const targetList = playerPattern.length >= oppPattern.length ? 'player' : 'opp';
      const src = targetList === 'player' ? playerPattern : oppPattern;
      if (src.length >= 2) {
        const extra = src[src.length - 1];
        if (extra[0] <= 12 && extra[2] === 0 && (extra[4] || 'normal') === 'normal') {
          notes.push({
            time: Math.round(baseMs + (extra[0] + 2) * stepMs),
            lane: (extra[1] + 1) % 4,
            side: targetList,
            sustain: 0,
            pitch: null,
            noteType: 'normal',
            hit: false,
            missed: false,
            sustainHeld: false,
            sustainComplete: false,
          });
        }
      }
    }

    return notes;
  }

  function makeNeonFang(diff) {
    const bpm = 112;
    const P = [
      { o: [[0,0,0,57],[2,1,0,60],[4,2,0,62],[6,3,2,64]], p: [] },
      { o: [], p: [[0,0,0,69],[2,1,0,72],[4,2,0,74],[6,3,2,76,'gold']] },
      { o: [[0,3,0,64],[2,2,0,62],[4,1,0,60],[6,0,2,57],[10,2,0,62],[12,1,0,60]], p: [] },
      { o: [], p: [[0,3,0,76],[2,2,0,74],[4,1,0,72],[6,0,2,69],[10,2,0,74,'gold'],[12,1,0,72]] },
      { o: [[0,1,2,60],[4,3,0,64],[6,2,0,62],[8,0,2,57],[12,1,0,60],[14,2,0,62]], p: [] },
      { o: [], p: [[0,1,2,72],[4,3,0,76],[6,2,0,74],[8,0,2,69],[12,1,0,72],[14,2,0,74,'gold']] },
      { o: [[0,0,0,57],[4,2,0,62],[8,1,2,60]], p: [[2,3,0,76],[6,1,0,72],[10,2,0,74],[12,0,2,69,'gold']] },
      { o: [[0,3,2,64],[6,2,0,62],[10,1,0,60]], p: [[2,0,0,69],[4,1,0,72],[8,3,2,76],[12,2,0,74],[14,3,0,76]] },
      { o: [[0,0,0,57],[2,1,0,60],[4,2,0,62],[6,3,0,64],[8,2,0,62],[10,1,0,60],[12,0,3,57]], p: [] },
      { o: [], p: [[0,0,0,69],[2,1,0,72],[4,2,0,74],[6,3,0,76],[8,2,0,74],[10,1,0,72],[12,0,3,69,'gold']] },
      { o: [[0,2,2,62],[4,3,2,64]], p: [[8,0,0,69],[9,1,0,72],[10,2,0,74],[12,3,3,76]] },
      { o: [], p: [[0,0,0,69],[2,3,0,76],[4,1,0,72],[6,2,0,74],[8,3,0,76,'gold'],[10,2,0,74],[12,0,3,69]] },
    ];
    return compileSong(bpm, P, diff);
  }

  function makeBassGraveyard(diff) {
    const bpm = 132;
    const P = [
      { o: [[0,0,0,55],[2,0,0,55],[4,2,0,62],[6,1,2,58],[10,3,0,64],[12,2,0,62],[14,1,0,58]], p: [] },
      { o: [], p: [[0,0,0,67],[2,0,0,67],[4,2,0,74],[6,1,2,70,'gold'],[10,3,0,76],[12,2,0,74],[14,1,0,70]] },
      { o: [[0,3,0,64],[3,2,0,62],[6,1,0,58],[8,0,2,55],[12,2,0,62],[14,3,0,64]], p: [] },
      { o: [], p: [[0,3,0,76],[3,2,0,74],[6,1,0,70],[7,3,0,null,'mine'],[8,0,2,67],[12,2,0,74],[14,3,0,76,'gold']] },
      { o: [[0,0,0,55],[2,1,0,58],[4,2,0,62],[6,3,0,64],[8,2,0,62],[10,1,0,58],[12,0,2,55]], p: [] },
      { o: [], p: [[0,0,0,67],[2,1,0,70],[4,2,0,74],[6,3,0,76],[8,2,0,74],[10,1,0,70],[12,0,2,67,'gold']] },
      { o: [[0,1,2,58],[4,3,0,64],[8,0,2,55],[12,2,0,62]], p: [[2,2,0,74],[6,1,0,70],[8,3,0,null,'mine'],[10,3,0,76],[14,0,0,67]] },
      { o: [[0,2,0,62],[2,3,0,64],[4,0,0,55],[6,1,2,58]], p: [[8,3,0,76],[10,2,0,74],[12,1,0,70],[14,0,2,67,'gold']] },
      { o: [[0,0,0,55],[2,2,0,62],[4,1,0,58],[6,3,0,64],[8,0,0,55],[9,1,0,58],[10,2,0,62],[12,3,3,64]], p: [] },
      { o: [], p: [[0,0,0,67],[2,2,0,74],[4,1,0,70],[6,3,0,76],[8,0,0,67],[9,1,0,70],[10,2,0,74],[12,3,3,76,'gold']] },
      { o: [[0,3,0,64],[2,1,0,58],[4,2,0,62],[6,0,2,55]], p: [[8,0,0,67],[10,2,0,74],[12,1,0,70],[14,3,0,76]] },
      { o: [], p: [[0,1,0,70],[2,3,0,76],[4,2,0,74],[6,0,0,67],[8,1,0,70],[10,2,0,74],[12,3,3,76,'gold']] },
    ];
    return compileSong(bpm, P, diff);
  }

  function makeOverdriveCrown(diff) {
    const bpm = 156;
    const P = [
      { o: [[0,0,0,60],[2,2,0,67],[4,1,0,63],[6,3,0,70],[8,2,0,67],[10,0,0,60],[12,3,2,70]], p: [] },
      { o: [], p: [[0,0,0,72],[2,2,0,79],[4,1,0,75],[6,3,0,82,'gold'],[8,2,0,79],[10,0,0,72],[12,3,2,82]] },
      { o: [[0,3,0,70],[1,2,0,67],[2,1,0,63],[4,0,0,60],[6,2,0,67],[8,3,0,70],[10,1,0,63],[12,0,2,60]], p: [] },
      { o: [], p: [[0,3,0,82],[1,2,0,79],[2,1,0,75],[4,0,0,72],[6,2,0,79],[7,0,0,null,'mine'],[8,3,0,82],[10,1,0,75],[12,0,2,72,'gold']] },
      { o: [[0,0,0,60],[2,1,0,63],[4,2,0,67],[6,3,0,70],[8,0,0,60],[10,3,0,70]], p: [[12,1,0,75],[13,2,0,79],[14,3,0,82]] },
      { o: [], p: [[0,0,0,72],[2,3,0,82],[4,1,0,75],[6,2,0,79],[8,0,0,72,'gold'],[10,1,0,75],[12,2,0,79],[14,3,0,82]] },
      { o: [[0,2,2,67],[4,0,0,60],[6,1,0,63],[8,3,2,70]], p: [[2,3,0,82],[4,1,0,null,'mine'],[6,2,0,79],[10,1,0,75],[12,0,0,72],[14,3,0,82]] },
      { o: [[0,0,0,60],[1,1,0,63],[2,2,0,67],[3,3,0,70],[4,2,0,67],[6,1,0,63]], p: [[8,3,0,82],[9,2,0,79],[10,1,0,75],[11,0,0,72],[12,1,0,75,'gold'],[14,2,0,79]] },
      { o: [[0,1,0,63],[2,3,0,70],[4,0,0,60],[6,2,0,67],[8,1,0,63],[10,3,0,70],[12,2,2,67]], p: [] },
      { o: [], p: [[0,1,0,75],[2,3,0,82],[4,0,0,72],[6,2,0,79],[8,1,0,75],[10,3,0,82],[12,2,2,79,'gold']] },
      { o: [[0,0,0,60],[2,3,0,70],[4,2,0,67],[6,1,0,63]], p: [[8,0,0,72],[9,2,0,79],[10,1,0,75],[11,3,0,82],[12,2,0,79],[14,0,2,72]] },
      { o: [], p: [[0,0,0,72],[2,1,0,75],[4,2,0,79],[6,3,0,82],[8,2,0,79],[10,1,0,75],[12,0,0,72],[13,1,0,75],[14,2,0,79],[15,3,0,82,'gold']] },
    ];
    return compileSong(bpm, P, diff);
  }

  // NEW BOSS TRACK: MIDNIGHT FANG (172 BPM DnB Boss vs. Sable!)
  function makeMidnightFang(diff) {
    const bpm = 172;
    const P = [
      { o: [[0,0,0,58],[2,2,0,65],[3,1,0,62],[4,3,0,68],[6,2,0,65],[8,0,0,58],[10,3,0,68],[12,1,2,62]], p: [] },
      { o: [], p: [[0,0,0,70],[2,2,0,77],[3,1,0,74],[4,3,0,80,'gold'],[6,2,0,77],[8,0,0,70],[10,3,0,80],[12,1,2,74]] },
      { o: [[0,3,0,68],[1,2,0,65],[2,1,0,62],[3,0,0,58],[4,2,0,65],[6,3,0,68],[8,1,0,62],[10,0,0,58],[12,2,0,65],[14,3,0,68]], p: [] },
      { o: [], p: [[0,3,0,80],[1,2,0,77],[2,1,0,74],[3,0,0,70],[4,2,0,77],[6,3,0,80],[7,1,0,null,'mine'],[8,1,0,74],[10,0,0,70],[12,2,0,77,'gold'],[14,3,0,80]] },
      // Boss drop
      { o: [[0,0,0,58],[2,3,0,68],[4,1,0,62],[6,2,0,65]], p: [[8,0,0,70],[9,1,0,74],[10,2,0,77],[11,3,0,80],[12,2,0,77],[14,0,0,70,'gold']] },
      { o: [[0,1,0,62],[2,3,0,68]], p: [[4,0,0,70],[6,2,0,77],[8,3,0,80],[9,2,0,77],[10,1,0,74],[11,0,0,70],[12,3,2,80],[15,2,0,null,'mine']] },
      { o: [[0,2,2,65],[4,0,2,58],[8,3,0,68],[10,1,0,62],[12,0,0,58]], p: [[2,3,0,80],[6,1,0,74],[10,2,0,77],[14,0,0,70,'gold']] },
      { o: [[0,0,0,58],[1,2,0,65],[2,1,0,62],[3,3,0,68],[4,0,0,58],[6,2,0,65]], p: [[8,3,0,80],[9,1,0,74],[10,2,0,77],[11,0,0,70],[12,1,0,74],[13,2,0,77],[14,3,0,80],[15,0,0,70]] },
      // Second wave with golden fever rush
      { o: [[0,0,0,58],[4,3,0,68],[8,1,0,62],[12,2,0,65]], p: [[0,0,0,70,'gold'],[2,1,0,74],[4,2,0,77],[6,3,0,80],[8,0,0,70],[10,2,0,77,'gold'],[12,1,0,74],[14,3,0,80]] },
      { o: [], p: [[0,3,0,80],[1,2,0,77],[2,1,0,74],[4,0,0,70],[6,2,0,77],[8,3,0,80],[9,1,0,74],[10,2,0,77],[12,0,3,70,'gold']] },
      { o: [[0,1,0,62],[2,3,0,68],[4,0,0,58],[6,2,0,65],[8,3,0,68],[10,1,0,62]], p: [[12,0,0,70],[13,1,0,74],[14,2,0,77],[15,3,0,80]] },
      { o: [], p: [[0,0,0,70],[2,3,0,80],[4,1,0,74],[6,2,0,77],[8,0,0,70,'gold'],[10,3,0,80],[12,1,0,74],[13,2,0,77],[14,3,0,80],[15,0,0,70,'gold']] },
    ];
    return compileSong(bpm, P, diff);
  }

  function compileSong(bpm, P, diff) {
    const notes = [];
    const sections = [];
    P.forEach((sec, i) => {
      notes.push(...buildSectionNotes(bpm, i, sec.o, sec.p, diff));
      sections.push({
        mustHit: sec.p.length >= sec.o.length,
        notes: [
          ...sec.o.map((x) => [x[0], x[1], x[2], 'opp', x[4] || 'normal']),
          ...sec.p.map((x) => [x[0], x[1], x[2], 'player', x[4] || 'normal']),
        ],
      });
    });
    notes.sort((a, b) => a.time - b.time);
    const stepMs = (60000 / bpm) / 4;
    return { notes, sections, durationMs: Math.round((P.length * 16 + 4) * stepMs) };
  }

  const SONGS = [
    {
      id: 'neon-fang',
      title: 'NEON FANG',
      opponentId: 'kairo',
      opponentName: 'KAIRO',
      opponentRole: 'Cyber-Fox DJ',
      genre: 'ELECTRO FUNK',
      bpm: 112,
      color: '#ff4fd8',
      stageTheme: 'rooftop',
      synthStyle: 'funk',
      description: 'Funky rooftop warm-up with crisp off-beat stabs, playful call-and-response, and golden Fever notes.',
      chords: [[57,60,64,67],[53,57,60,64],[55,59,62,65],[52,55,59,62]],
      buildChart: makeNeonFang,
    },
    {
      id: 'bass-graveyard',
      title: 'BASS GRAVEYARD',
      opponentId: 'bram',
      opponentName: 'BRAM',
      opponentRole: 'Bassist Werewolf',
      genre: 'SYNTH PUNK',
      bpm: 132,
      color: '#00e5ff',
      stageTheme: 'alley',
      synthStyle: 'punk',
      description: 'Moonlit alley showdown with punchy rock-synth basslines, staircases, and your first Hazard Mines (dodge them!).',
      chords: [[55,58,62,65],[51,55,58,62],[53,57,60,64],[50,53,57,60]],
      buildChart: makeBassGraveyard,
    },
    {
      id: 'overdrive-crown',
      title: 'OVERDRIVE CROWN',
      opponentId: 'vex',
      opponentName: 'VEX',
      opponentRole: 'Arcade Dragon Idol',
      genre: 'BREAKBEAT RAVE',
      bpm: 156,
      color: '#ffde3b',
      stageTheme: 'arena',
      synthStyle: 'overdrive',
      description: 'High-voltage arena rave packed with rapid arpeggios, lightning runs, and explosive Fever score drops.',
      chords: [[60,63,67,70],[56,60,63,67],[58,62,65,69],[55,58,62,65]],
      buildChart: makeOverdriveCrown,
    },
    {
      id: 'midnight-fang',
      title: 'MIDNIGHT FANG',
      opponentId: 'sable',
      opponentName: 'SABLE',
      opponentRole: 'Neon Cyber-Wolf BOSS',
      genre: 'DRUM & BASS BOSS',
      bpm: 172,
      color: '#ff2e5f',
      stageTheme: 'boss',
      synthStyle: 'boss',
      isBoss: true,
      description: 'Blazing 172 BPM boss battle! Dodge spiky mines, snag golden Fever bursts, and out-sing the apex beast.',
      chords: [[58,61,65,68],[54,58,61,65],[56,60,63,67],[53,56,60,63]],
      buildChart: makeMidnightFang,
    },
  ];

  function parsePsychEngineChart(json, fallbackName = 'CUSTOM CHART') {
    const song = json.song || json;
    if (!song || !Array.isArray(song.notes)) {
      throw new Error('Not a valid PsychEngine/FNF chart JSON (missing song.notes array).');
    }
    const bpm = Number(song.bpm) || 120;
    const notes = [];
    const sections = [];
    let maxMs = 20000;

    song.notes.forEach((sec, secIdx) => {
      const mustHit = Boolean(sec.mustHitSection);
      const secNotes = [];
      const arr = Array.isArray(sec.sectionNotes) ? sec.sectionNotes : [];
      arr.forEach((n) => {
        const time = Number(n[0]);
        const rawLane = Number(n[1]);
        const sustain = Number(n[2]) || 0;
        const rawType = String(n[3] || '').toLowerCase();
        if (!Number.isFinite(time) || rawLane < 0 || rawLane > 7) return;

        let noteType = 'normal';
        if (rawType.includes('hurt') || rawType.includes('mine') || rawType.includes('hazard')) noteType = 'mine';
        else if (rawType.includes('gold') || rawType.includes('fever')) noteType = 'gold';

        const lane = rawLane % 4;
        const side = mustHit ? (rawLane < 4 ? 'player' : 'opp') : (rawLane < 4 ? 'opp' : 'player');

        notes.push({
          time: Math.round(time),
          lane,
          side,
          sustain: Math.round(sustain),
          noteType,
          pitch: null,
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
        maxMs = Math.max(maxMs, time + sustain + 2000);
        const stepMs = (60000 / bpm) / 4;
        const relStep = Math.max(0, Math.min(15, Math.round((time - secIdx * 16 * stepMs) / stepMs)));
        secNotes.push([relStep, lane, Math.round(sustain / stepMs), side, noteType]);
      });
      sections.push({ mustHit, notes: secNotes });
    });

    notes.sort((a, b) => a.time - b.time);

    return {
      id: 'custom-' + Date.now(),
      title: String(song.song || fallbackName).toUpperCase(),
      opponentId: 'vex',
      opponentName: String(song.player2 || 'RIVAL').toUpperCase(),
      opponentRole: 'Imported Chart',
      genre: 'CUSTOM FNF',
      bpm,
      color: '#76ff33',
      stageTheme: 'arena',
      synthStyle: 'funk',
      isCustom: true,
      description: `Imported PsychEngine/FNF chart (${notes.length} notes, ${bpm} BPM).`,
      chords: [[57,60,64,67],[53,57,60,64],[55,59,62,65],[52,55,59,62]],
      buildChart: () => ({
        notes: notes.map((n) => ({ ...n, hit: false, missed: false, sustainHeld: false, sustainComplete: false })),
        sections,
        durationMs: Math.round(maxMs),
      }),
    };
  }

  function exportToPsychEngineJson(song, chartData) {
    const stepMs = (60000 / song.bpm) / 4;
    const totalSec = Math.max(1, Math.ceil((chartData.durationMs / stepMs) / 16));
    const sectionArr = [];
    for (let i = 0; i < totalSec; i++) {
      const srcSec = chartData.sections && chartData.sections[i];
      sectionArr.push({
        lengthInSteps: 16,
        mustHitSection: srcSec ? Boolean(srcSec.mustHit) : true,
        bpm: song.bpm,
        changeBPM: false,
        sectionNotes: [],
      });
    }
    chartData.notes.forEach((n) => {
      const secIdx = Math.max(0, Math.min(totalSec - 1, Math.floor(n.time / (16 * stepMs))));
      const rawLane = n.side === 'player' ? n.lane : n.lane + 4;
      const entry = [n.time, rawLane, n.sustain || 0];
      if (n.noteType === 'mine') entry.push('Hurt Note');
      else if (n.noteType === 'gold') entry.push('Gold Note');
      sectionArr[secIdx].sectionNotes.push(entry);
    });

    return JSON.stringify({
      song: {
        song: song.title,
        bpm: song.bpm,
        speed: 2.0,
        needsVoices: false,
        player1: 'pip',
        player2: song.opponentId,
        notes: sectionArr,
      },
    }, null, 2);
  }

  window.FangSongs = {
    list: SONGS,
    parsePsychEngineChart,
    exportToPsychEngineJson,
  };
})();
