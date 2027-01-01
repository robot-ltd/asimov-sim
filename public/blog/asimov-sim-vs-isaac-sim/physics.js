const split = document.getElementById('lab-split');
function showBoxes() {
  split.parentElement.style.setProperty('--split', split.value + '%');
  split.setAttribute('aria-valuetext', split.value + '% collision view');
}
split.hidden = false;
split.addEventListener('input', showBoxes);
showBoxes();

function plotFootfall() {
  // Sum of left_N and right_N in a1-footfall.csv, steps 532–644 (760–920 ms).
  // Embed just the plotted window so the full 10 s download stays optional.
  const forces = [
    203.0733, 202.8331, 202.0882, 201.2443, 200.2970, 199.2953, 198.2518, 197.1703,
    199.1604, 197.9058, 196.6544, 195.3982, 194.1351, 192.8650, 190.3587, 189.8229,
    188.9129, 187.8764, 186.5545, 185.4917, 184.4359, 190.9137, 189.1049, 187.6875,
    186.9996, 186.6641, 186.5597, 186.3094, 167.2793, 166.9640, 166.3433, 165.6237,
    164.9080, 164.2519, 163.6777, 163.2173, 163.4583, 163.0823, 149.1792, 148.8781,
    148.7008, 264.7553, 265.6723, 260.5811, 253.6938, 246.2629, 238.9823, 232.1992,
    531.2185, 496.5137, 467.2290, 442.6271, 421.4111, 402.9373, 386.7177, 372.3555,
    359.5166, 347.6349, 332.5986, 323.4017, 314.5331, 305.8565, 297.2677, 288.7014,
    280.1249, 271.4765, 262.8906, 254.3176, 262.3440, 253.8997, 245.7807, 237.4946,
    231.4941, 226.1023, 222.0989, 219.3911, 217.6703, 215.8060, 231.0592, 225.8605,
    225.9907, 225.9418, 225.7828, 225.5367, 225.2083, 224.7774, 224.2638, 223.6938,
    244.1135, 243.9890, 243.6268, 243.1248, 242.5254, 241.8554, 241.1331, 240.3616,
    239.5441, 238.6845, 250.6165, 250.0508, 249.3766, 248.6109, 247.7696, 246.8573,
    245.8843, 244.8551, 243.7812, 242.6489, 248.4516, 247.5512, 246.5843, 245.5717,
    244.5067,
  ];
  const interval = 14; // One 50 Hz sample per 14 physics steps.

  const points = forces.map((force, i) => i + ',' + (600 - force));
  const samples = document.getElementById('sample-trace');
  const offset = document.getElementById('sample-offset');
  document.getElementById('force-trace').setAttribute('points', points.join(' '));

  function sample() {
    const phase = offset.valueAsNumber;
    const times = [];
    for (let i = phase; i < forces.length; i += interval) times.push(i);
    samples.setAttribute('points', times.map(i => points[i]).join(' '));
    // Zero-length rounded strokes keep the markers circular as the chart resizes.
    document.getElementById('sample-dots').setAttribute('d', times.map(i => 'M' + points[i] + 'h0').join(' '));
    const peak = Math.max(...times.map(i => forces[i])).toFixed(1);
    const ms = (phase * 1000 / 700).toFixed(2);
    document.getElementById('sample-peak').value = peak + ' N';
    document.getElementById('offset-ms').value = ms + ' ms';
    offset.setAttribute('aria-valuetext', ms + ' milliseconds, sampled peak ' + peak + ' newtons');
  }

  offset.addEventListener('input', sample);
  sample();
  document.getElementById('force-chart').hidden = false;
}

plotFootfall();
