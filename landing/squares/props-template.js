/**
 * Fixed Super Bowl LXI novelty sheet. IDs are mirrored in
 * supabase/functions/_shared/squares_logic.ts and the squares-api validator.
 * first_scoring_team stores team_top / team_left; labels use the board names.
 */
(function (root) {
  const PROPS = [
    {
      id: 'coin_toss',
      title: 'Coin Toss',
      options: [
        { id: 'heads', label: 'Heads' },
        { id: 'tails', label: 'Tails' },
      ],
    },
    {
      id: 'anthem_length',
      title: 'National Anthem Length',
      options: [
        { id: 'under_2', label: 'Under 2:00' },
        { id: 'over_2', label: 'Over 2:00' },
      ],
    },
    {
      id: 'first_score_type',
      title: 'First Score of the Game',
      options: [
        { id: 'touchdown', label: 'Touchdown' },
        { id: 'fg_safety', label: 'Field Goal / Safety' },
      ],
    },
    {
      id: 'first_scoring_team',
      title: 'First Scoring Team',
      dynamicTeams: true,
      options: [
        { id: 'team_top', label: 'Top team' },
        { id: 'team_left', label: 'Left team' },
      ],
    },
    {
      id: 'halftime_opener',
      title: 'Halftime Show Opener',
      options: [
        { id: 'solo', label: 'Solo Track' },
        { id: 'medley', label: 'Medley / Guest' },
      ],
    },
    {
      id: 'longest_td',
      title: 'Longest Touchdown',
      options: [
        { id: 'under_35_5', label: 'Under 35.5 yds' },
        { id: 'over_35_5', label: 'Over 35.5 yds' },
      ],
    },
    {
      id: 'lead_changes',
      title: 'Lead Changes',
      options: [
        { id: '0_2', label: '0–2' },
        { id: '3_4', label: '3–4' },
        { id: '5_plus', label: '5+' },
      ],
    },
    {
      id: 'overtime',
      title: 'Overtime',
      options: [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ],
    },
    {
      id: 'gatorade_color',
      title: 'Gatorade Bath Color',
      options: [
        { id: 'orange', label: 'Orange' },
        { id: 'yellow_lime', label: 'Yellow / Lime' },
        { id: 'blue', label: 'Blue' },
        { id: 'clear', label: 'Clear' },
      ],
    },
    {
      id: 'mvp_position',
      title: 'Super Bowl MVP Position',
      options: [
        { id: 'qb', label: 'QB' },
        { id: 'wr_rb', label: 'WR / RB' },
        { id: 'defense', label: 'Defense' },
      ],
    },
  ];

  function labeledProps(teamTop, teamLeft) {
    return PROPS.map(function (prop) {
      if (!prop.dynamicTeams) return prop;
      return {
        id: prop.id,
        title: prop.title,
        dynamicTeams: true,
        options: [
          { id: 'team_top', label: teamTop || 'Top team' },
          { id: 'team_left', label: teamLeft || 'Left team' },
        ],
      };
    });
  }

  function optionLabel(propId, optionId, teamTop, teamLeft) {
    const props = labeledProps(teamTop, teamLeft);
    const prop = props.find(function (item) { return item.id === propId; });
    if (!prop) return optionId || '';
    const opt = prop.options.find(function (item) { return item.id === optionId; });
    return opt ? opt.label : (optionId || '');
  }

  const api = {
    PROPS: PROPS,
    PROP_IDS: PROPS.map(function (p) { return p.id; }),
    labeledProps: labeledProps,
    optionLabel: optionLabel,
  };

  root.SquaresPropsTemplate = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
