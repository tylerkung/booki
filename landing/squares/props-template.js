/**
 * Super Bowl LXI Party Props sheet. IDs stay in lockstep with
 * supabase/functions/_shared/squares_logic.ts and the squares-api validator.
 * Team props store team_top / team_left; labels use the board names.
 */
(function (root) {
  const SECTIONS = [
    { id: 'pregame', label: 'PRE-GAME' },
    { id: 'action', label: 'GAME ACTION' },
    { id: 'halftime', label: 'HALFTIME SHOW' },
    { id: 'postgame', label: 'POST-GAME' },
  ];

  const PROPS = [
    { id: 'coin_toss', section: 'pregame', kind: 'choice', title: 'Coin Toss', options: [
      { id: 'heads', label: 'Heads' }, { id: 'tails', label: 'Tails' },
    ] },
    { id: 'coin_toss_winner', section: 'pregame', kind: 'choice', title: 'Coin Toss Winner', dynamicTeams: true, options: [
      { id: 'team_top', label: 'Top team' }, { id: 'team_left', label: 'Left team' },
    ] },
    { id: 'anthem_length', section: 'pregame', kind: 'choice', title: 'National Anthem Length', options: [
      { id: 'under_2', label: 'Under 2:00' }, { id: 'over_2', label: 'Over 2:00' },
    ] },
    { id: 'first_score_type', section: 'action', kind: 'choice', title: 'First Score of the Game', options: [
      { id: 'touchdown', label: 'Touchdown' }, { id: 'fg_safety', label: 'FG or Safety' },
    ] },
    { id: 'first_scoring_team', section: 'action', kind: 'choice', title: 'First Scoring Team', dynamicTeams: true, options: [
      { id: 'team_top', label: 'Top team' }, { id: 'team_left', label: 'Left team' },
    ] },
    { id: 'first_td_type', section: 'action', kind: 'choice', title: 'First Touchdown Type', options: [
      { id: 'passing', label: 'Passing' }, { id: 'rushing', label: 'Rushing' }, { id: 'def_st', label: 'Def or ST' },
    ] },
    { id: 'longest_td', section: 'action', kind: 'choice', title: 'Longest Touchdown', options: [
      { id: 'under_39_5', label: 'Under 39.5 yds' }, { id: 'over_39_5', label: 'Over 39.5 yds' },
    ] },
    { id: 'turnover_first_half', section: 'action', kind: 'choice', title: 'Turnover in the 1st Half?', options: [
      { id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' },
    ] },
    { id: 'missed_kick', section: 'action', kind: 'choice', title: 'Any Missed Kick (FG or PAT)?', options: [
      { id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' },
    ] },
    { id: 'fourth_down_first_half', section: 'action', kind: 'choice', title: 'Successful 4th-Down Conversion in 1st Half?', options: [
      { id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' },
    ] },
    { id: 'lead_changes', section: 'action', kind: 'choice', title: 'Lead Changes', options: [
      { id: '3_or_fewer', label: '3 or fewer' }, { id: '4_or_more', label: '4 or more' },
    ] },
    { id: 'overtime', section: 'action', kind: 'choice', title: 'Will the Game Go to Overtime?', options: [
      { id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' },
    ] },
    { id: 'exact_combined_final', section: 'action', kind: 'number', title: 'Exact Combined Final Score', placeholder: '48', min: 0, max: 200 },
    { id: 'surprise_guest', section: 'halftime', kind: 'choice', title: 'Surprise Guest Appearance?', options: [
      { id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' },
    ] },
    { id: 'outfit_changes', section: 'halftime', kind: 'choice', title: 'Outfit Changes', options: [
      { id: '2_or_fewer', label: '2 or fewer' }, { id: '3_or_more', label: '3 or more' },
    ] },
    { id: 'first_song_energy', section: 'halftime', kind: 'choice', title: 'First Song Energy', options: [
      { id: 'upbeat', label: 'Upbeat Banger' }, { id: 'slow', label: 'Slow Intro' },
    ] },
    { id: 'bold_halftime_call', section: 'halftime', kind: 'text', title: 'Bold Halftime Call', placeholder: 'Surprise guest or opening song' },
    { id: 'mvp_position', section: 'postgame', kind: 'choice', title: 'Super Bowl MVP Position', options: [
      { id: 'qb', label: 'QB' }, { id: 'wr_te', label: 'WR or TE' }, { id: 'rb', label: 'RB' }, { id: 'defense', label: 'Defense' },
    ] },
    { id: 'gatorade_color', section: 'postgame', kind: 'choice', title: 'Gatorade Bath Color', options: [
      { id: 'orange', label: 'Orange', swatch: '#F28C28' },
      { id: 'blue', label: 'Blue', swatch: '#2F6BFF' },
      { id: 'yellow_lime', label: 'Yellow/Lime', swatch: '#C6E04A' },
      { id: 'red', label: 'Red', swatch: '#E23B3B' },
      { id: 'clear_water', label: 'Clear/Water', swatch: '#D7F4FF' },
      { id: 'none', label: 'None', swatch: '#3A3D4A' },
    ] },
    { id: 'exact_winning_margin', section: 'postgame', kind: 'number', title: 'Exact Winning Margin', placeholder: '6', min: 0, max: 80 },
  ];

  function labeledProps(teamTop, teamLeft) {
    return PROPS.map(function (prop) {
      if (!prop.dynamicTeams) return prop;
      return Object.assign({}, prop, {
        options: [
          { id: 'team_top', label: teamTop || 'Top team' },
          { id: 'team_left', label: teamLeft || 'Left team' },
        ],
      });
    });
  }

  function propById(propId) {
    return PROPS.find(function (item) { return item.id === propId; }) || null;
  }

  function optionLabel(propId, optionId, teamTop, teamLeft) {
    const prop = labeledProps(teamTop, teamLeft).find(function (item) { return item.id === propId; });
    if (!prop) return optionId || '';
    if (prop.kind !== 'choice') return optionId || '';
    const opt = (prop.options || []).find(function (item) { return item.id === optionId; });
    return opt ? opt.label : (optionId || '');
  }

  function tileClass(count) {
    if (count <= 2) return 'is-2';
    if (count === 3) return 'is-3';
    if (count === 4) return 'is-4';
    return 'is-6';
  }

  const api = {
    SECTIONS: SECTIONS,
    PROPS: PROPS,
    PROP_IDS: PROPS.map(function (p) { return p.id; }),
    labeledProps: labeledProps,
    propById: propById,
    optionLabel: optionLabel,
    tileClass: tileClass,
  };

  root.SquaresPropsTemplate = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
