import 'package:invoicepal_api/invoicepal_api.dart';

import '../l10n/app_localizations.dart';

/// Units in the order the item form offers them (GST UQC codes, decision D12).
final List<Unit> unitChoices = [
  Unit.PCS, Unit.KGS, Unit.GMS, Unit.QTL, Unit.LTR, Unit.MLT, Unit.MTR, Unit.BOX, //
  Unit.PAC, Unit.DOZ, Unit.BAG, Unit.BTL, Unit.SET, Unit.PRS, Unit.OTH,
];

/// The unit's short name in the app's language, e.g. "kg", "किलो", "కిలో".
String unitName(AppLocalizations l, Unit unit) => switch (unit) {
      Unit.PCS => l.unitPcs,
      Unit.KGS => l.unitKgs,
      Unit.GMS => l.unitGms,
      Unit.QTL => l.unitQtl,
      Unit.LTR => l.unitLtr,
      Unit.MLT => l.unitMlt,
      Unit.MTR => l.unitMtr,
      Unit.BOX => l.unitBox,
      Unit.PAC => l.unitPac,
      Unit.DOZ => l.unitDoz,
      Unit.BAG => l.unitBag,
      Unit.BTL => l.unitBtl,
      Unit.SET => l.unitSet,
      Unit.PRS => l.unitPrs,
      _ => l.unitOth,
    };
