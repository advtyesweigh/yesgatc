using System.Text.Json;
using Yesgatc.CertificateWorker.Models;
using Yesgatc.CertificateWorker.Services;
using Xunit;

namespace Yesgatc.CertificateWorker.Tests;

public sealed class CertificateSequenceTests
{
    [Fact]
    public void Parse_reads_the_trailing_number()
    {
        Assert.Equal(3938, SiteCalibrationRecord.ParseCertificateSequence("IND/GATC/KL/26/04/26/3938"));
    }

    [Fact]
    public void Parse_rejects_a_blank_or_non_numeric_tail()
    {
        Assert.Null(SiteCalibrationRecord.ParseCertificateSequence(""));
        Assert.Null(SiteCalibrationRecord.ParseCertificateSequence("IND/GATC/KL/26/04/26/"));
    }

    [Fact]
    public void Signer_query_puts_the_sequence_range_last()
    {
        Assert.Equal(SiteCalibrationRecord.LegacySignedSequenceMax, SiteCalibrationQueue.SignerSequenceAfter);
        var clauses = SiteCalibrationQueue.PdfSigner("rc-1");
        Assert.Equal("certificateSequence", clauses[^1].Field);
        Assert.Equal(QueueCompare.GreaterThan, clauses[^1].Compare);
        Assert.Equal(SiteCalibrationQueue.SignerSequenceAfter, clauses[^1].Number);
        Assert.Contains(clauses, clause => clause.Field == "signedCertificatePdfUrl" && clause.Compare == QueueCompare.Equal && clause.Text == "");
    }

    [Fact]
    public void Upload_query_puts_the_signed_url_inequality_last()
    {
        var clauses = SiteCalibrationQueue.SignedUpload(null);
        Assert.Equal("signedCertificatePdfUrl", clauses[^1].Field);
        Assert.Equal(QueueCompare.NotEqual, clauses[^1].Compare);
        Assert.Contains(clauses, clause => clause.Field == "emaapSignedPdfUploadedAt" && clause.Compare == QueueCompare.Equal && clause.Text == "");
        Assert.Equal("signedCertificatePdfUrl", SiteCalibrationQueue.OrderByField(clauses));
    }

    [Fact]
    public void Signer_query_json_uses_null_and_integer_values()
    {
        var json = JsonSerializer.Serialize(
            SiteCalibrationQueue.StructuredQuery("siteCalibrations", SiteCalibrationQueue.PdfSigner(null)));
        Assert.Contains("\"stringValue\":\"\"", json, StringComparison.Ordinal);
        Assert.DoesNotContain("nullValue", json, StringComparison.Ordinal);
        Assert.Contains("\"integerValue\":\"2304\"", json, StringComparison.Ordinal);
        Assert.Contains("GREATER_THAN", json, StringComparison.Ordinal);
        Assert.Contains("certificateSequence", json, StringComparison.Ordinal);
    }
}
