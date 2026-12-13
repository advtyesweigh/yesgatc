using Yesgatc.CertificateWorker.Services;
using Xunit;

namespace Yesgatc.CertificateWorker.Tests;

public sealed class EmaapIssuedPdfActionTests
{
    [Theory]
    [InlineData("Generate Certificate", true)]
    [InlineData("  generate   certificate ", true)]
    [InlineData("Download", false)]
    [InlineData("Download Certificate", false)]
    [InlineData("Upload Signed PDF", false)]
    public void Generate_label(string label, bool expected) =>
        Assert.Equal(expected, EmaapIssuedPdfAction.IsGenerateCertificateLabel(label));

    [Theory]
    [InlineData("Download", true)]
    [InlineData("Download Certificate", true)]
    [InlineData("Generate Certificate", false)]
    [InlineData("Download Temp Certificate", false)]
    public void Pdf_download_label(string label, bool expected) =>
        Assert.Equal(expected, EmaapIssuedPdfAction.IsPdfDownloadLabel(label));

    [Theory]
    [InlineData("Generate Certificate")]
    [InlineData("Download")]
    [InlineData("Download Certificate")]
    public void Issued_action_accepts_current_emaap_labels(string label) =>
        Assert.True(EmaapIssuedPdfAction.IsIssuedPdfActionLabel(label));

    [Fact]
    public void Receipt_date_before_today_becomes_today()
    {
        var today = EmaapCertificateGenerationAutomation.NotBeforeToday("2026-12-08");
        Assert.Equal(EmaapCertificateGenerationAutomation.NotBeforeToday(null), today);
        Assert.NotEqual("2026-12-08", today);
    }

    [Fact]
    public void Receipt_date_today_or_later_is_kept()
    {
        var today = EmaapCertificateGenerationAutomation.NotBeforeToday(null);
        Assert.Equal(today, EmaapCertificateGenerationAutomation.NotBeforeToday(today));
        Assert.Equal("2099-01-01", EmaapCertificateGenerationAutomation.NotBeforeToday("2099-01-01"));
    }

    [Fact]
    public void Form_save_body_yields_the_issued_record_id()
    {
        const string body =
            "{\"_resultflag\":\"1\",\"message\":\"Record saved successfully\",\"id\":3531409}";
        Assert.Equal(3531409L, EmaapCertificateGenerationAutomation.TryParseFormSaveRecordId(body));
    }

    [Fact]
    public void Upload_signed_pdf_success_is_stored()
    {
        var outcome = EmaapCertificatesIssuedAutomation.ParseUploadSignedPdfResponse(
            200,
            "{\"_resultflag\":\"1\",\"message\":\"Signed PDF uploaded successfully.\"}");
        Assert.True(outcome.Stored);
        Assert.Equal("Signed PDF uploaded successfully.", outcome.Message);
    }

    [Fact]
    public void Upload_signed_pdf_server_error_is_not_stored()
    {
        var outcome = EmaapCertificatesIssuedAutomation.ParseUploadSignedPdfResponse(
            400,
            "{\"_resultflag\":\"0\",\"message\":\"relation log_activity does not exist\"}");
        Assert.False(outcome.Stored);
        Assert.Contains("log_activity", outcome.Message);
        Assert.Contains("HTTP 400", outcome.Message);
    }

    [Fact]
    public void Failed_form_save_has_no_record_id()
    {
        Assert.Null(EmaapCertificateGenerationAutomation.TryParseFormSaveRecordId(
            "{\"_resultflag\":\"0\",\"message\":\"System error\"}"));
        Assert.Null(EmaapCertificateGenerationAutomation.TryParseFormSaveRecordId("not-json"));
    }
}
