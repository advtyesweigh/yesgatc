using Yesgatc.CertificateWorker.Models;

namespace Yesgatc.CertificateWorker.Services;

/// <summary>
/// Image-stamped certificates waiting for the central digital signature.
/// </summary>
internal static class DigitalSignHoldQueueFilter
{
    public static IReadOnlyList<SiteCalibrationRecord> Apply(
        IEnumerable<SiteCalibrationRecord> records,
        string? rcId = null) =>
        records
            .Where(record => record.IsEligibleForDigitalSignHold)
            .Where(record =>
                string.IsNullOrWhiteSpace(rcId)
                || string.Equals(record.RcId, rcId, StringComparison.Ordinal))
            .OrderBy(record => SiteCalibrationRecord.ParseCertificateSequence(record.CertificateNumber) ?? int.MaxValue)
            .ThenBy(record => record.CertifiedAt ?? record.Id)
            .ToList();
}
