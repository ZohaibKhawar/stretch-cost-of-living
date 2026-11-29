// Take-home pay for one employee with only employment income, following the
// annual (Option 1) formulas in CRA's T4127 Payroll Deductions Formulas, and
// Quebec's own income tax for Quebec. Rates and amounts live in data/tax.json.
// Pure functions, no DOM, so tests/tax.test.mjs can run them in Node.

const pos = (v) => Math.max(0, v);

/** Tax on income under [[threshold, rate], ...], thresholds ascending from 0. */
export function bracketTax(income, brackets) {
  let tax = 0;
  for (let i = 0; i < brackets.length; i++) {
    const [from, rate] = brackets[i];
    const to = i + 1 < brackets.length ? brackets[i + 1][0] : Infinity;
    if (income <= from) break;
    tax += (Math.min(income, to) - from) * rate;
  }
  return tax;
}

/** A basic personal amount that shrinks between two incomes (federal, Manitoba). */
function phasedAmount(spec, income) {
  if (typeof spec === "number") return spec;
  if (income <= spec.from) return spec.max;
  if (income >= spec.to) return spec.min;
  return spec.max - ((income - spec.from) * (spec.max - spec.min)) / (spec.to - spec.from);
}

function ontarioExtras(rules, A, T4) {
  const [[t1, r1], [t2, r2]] = rules.surtax;
  const surtax = pos(T4 - t1) * r1 + pos(T4 - t2) * r2;
  const reduction = pos(Math.min(T4 + surtax, 2 * rules.taxReduction - (T4 + surtax)));
  let premium = 0;
  for (const [from, base, rate, cap] of rules.healthPremium) {
    if (A > from) premium = Math.min(cap, base + rate * (A - from));
  }
  return { surtax, reduction, premium };
}

/**
 * Yearly take-home pay.
 * @param {number} gross yearly pay before tax
 * @param {string} prov two-letter province or territory code
 * @param {object} tax the parsed data/tax.json
 * @returns {{gross, pension, ei, qpip, federal, provincial, incomeTax, contributions, net, rate}}
 */
export function takeHome(gross, prov, tax) {
  const I = pos(Number(gross) || 0);
  const quebec = prov === "QC";
  const p = tax.provinces[prov];
  if (!p) throw new Error(`No tax rules for ${prov}`);

  // CPP or QPP: base plus first additional on earnings up to the YMPE, and the
  // second additional (CPP2/QPP2) between the YMPE and the YAMPE.
  const plan = tax.pension[quebec ? "QPP" : "CPP"];
  const pension1 = plan.rate * pos(Math.min(I, tax.pension.ympe) - tax.pension.exemption);
  const pension2 = tax.pension.secondRate * pos(Math.min(I, tax.pension.yampe) - tax.pension.ympe);
  const pensionBase = (pension1 * plan.baseRate) / plan.rate;
  const pensionEnhanced = pension1 - pensionBase + pension2; // deducted from income, not a credit
  const ei = (quebec ? tax.ei.rateQC : tax.ei.rate) * Math.min(I, tax.ei.maxInsurable);
  const qpip = quebec ? tax.qpip.rate * Math.min(I, tax.qpip.maxInsurable) : 0;

  const A = pos(I - pensionEnhanced);
  const employment = Math.min(I, tax.federal.employmentAmount);

  // Federal: brackets, minus 14% credits for the basic personal amount, base
  // CPP/QPP, EI, QPIP and the Canada employment amount.
  const fedLow = tax.federal.brackets[0][1];
  const bpaf = phasedAmount(tax.federal.bpa, A);
  let federal = pos(bracketTax(A, tax.federal.brackets) - fedLow * (bpaf + pensionBase + ei + qpip + employment));
  if (quebec) federal *= 1 - tax.federal.quebecAbatement;

  let provincial;
  if (quebec) {
    // Quebec: deduction for workers, then the basic personal amount at the lowest rate.
    const worker = Math.min(p.workerDeduction.rate * I, p.workerDeduction.max);
    const Aq = pos(I - pensionEnhanced - worker);
    provincial = pos(bracketTax(Aq, p.brackets) - p.brackets[0][1] * p.bpa);
  } else {
    const low = p.brackets[0][1];
    const bpa = p.bpa === "federal" ? bpaf : phasedAmount(p.bpa, A);
    const yukonEmployment = p.employmentAmount ? employment : 0;
    const T4 = pos(bracketTax(A, p.brackets) - low * (bpa + pensionBase + ei + yukonEmployment));
    provincial = T4;
    if (p.surtax) {
      const on = ontarioExtras(p, A, T4);
      provincial = T4 + on.surtax + on.premium - on.reduction;
    }
    if (p.lowIncomeReduction) {
      const r = p.lowIncomeReduction;
      provincial = T4 - pos(Math.min(T4, r.amount - pos(A - r.from) * r.rate));
    }
    provincial = pos(provincial);
  }

  const pension = pension1 + pension2;
  const incomeTax = federal + provincial;
  const contributions = pension + ei + qpip;
  const net = I - incomeTax - contributions;
  return { gross: I, pension, ei, qpip, federal, provincial, incomeTax, contributions, net, rate: I ? ((incomeTax + contributions) / I) * 100 : 0 };
}
