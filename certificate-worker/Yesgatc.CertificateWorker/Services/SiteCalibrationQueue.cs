#if !DSC_ENGINE
using Google.Cloud.Firestore;
#endif
using System.Globalization;

namespace Yesgatc.CertificateWorker.Services;

public enum QueueCompare
{
    Equal,
    IsNull,
    GreaterThan,
    NotEqual,
}

public readonly record struct QueueClause(
    string Field,
    QueueCompare Compare,
    string? Text = null,
    int? Number = null);

/// <summary>
/// The two siteCalibrations queries that replace a full certified scan.
/// The range or not-equal clause is last, matching the composite indexes.
/// </summary>
public static class SiteCalibrationQueue
{
    /// <summary>Same cutoff as <c>SiteCalibrationRecord.LegacySignedSequenceMax</c>.</summary>
    public const int SignerSequenceAfter = 2304;

    public static IReadOnlyList<QueueClause> PdfSigner(string? rcId)
    {
        var clauses = new List<QueueClause>();
        if (!string.IsNullOrWhiteSpace(rcId))
        {
            clauses.Add(new QueueClause("rcId", QueueCompare.Equal, rcId.Trim()));
        }

        clauses.Add(new QueueClause("status", QueueCompare.Equal, "certified"));
        // Empty string, not null. A composite index omits documents where the field was never written.
        clauses.Add(new QueueClause("signedCertificatePdfUrl", QueueCompare.Equal, ""));
        clauses.Add(new QueueClause(
            "certificateSequence",
            QueueCompare.GreaterThan,
            Number: SignerSequenceAfter));
        return clauses;
    }

    public static IReadOnlyList<QueueClause> SignedUpload(string? rcId)
    {
        var clauses = new List<QueueClause>
        {
            new("status", QueueCompare.Equal, "certified"),
        };
        if (!string.IsNullOrWhiteSpace(rcId))
        {
            clauses.Add(new QueueClause("rcId", QueueCompare.Equal, rcId.Trim()));
        }

        clauses.Add(new QueueClause("emaapSignedPdfUploadedAt", QueueCompare.Equal, ""));
        clauses.Add(new QueueClause("signedCertificatePdfUrl", QueueCompare.NotEqual, ""));
        return clauses;
    }

    public static string? OrderByField(IReadOnlyList<QueueClause> clauses)
    {
        string? field = null;
        foreach (var clause in clauses)
        {
            if (clause.Compare is QueueCompare.GreaterThan or QueueCompare.NotEqual)
            {
                field = clause.Field;
            }
        }

        return field;
    }

    public static Dictionary<string, object> StructuredQuery(
        string collection,
        IReadOnlyList<QueueClause> clauses)
    {
        if (clauses.Count == 0)
        {
            throw new InvalidOperationException($"A {collection} query needs at least one filter.");
        }

        var filters = clauses.Select(ToFieldFilter).ToArray();
        object where = filters.Length == 1
            ? filters[0]
            : new Dictionary<string, object>
            {
                ["compositeFilter"] = new Dictionary<string, object>
                {
                    ["op"] = "AND",
                    ["filters"] = filters,
                },
            };

        var structured = new Dictionary<string, object>
        {
            ["from"] = new[] { new Dictionary<string, string> { ["collectionId"] = collection } },
            ["where"] = where,
        };
        var orderBy = OrderByField(clauses);
        if (!string.IsNullOrWhiteSpace(orderBy))
        {
            structured["orderBy"] = new[]
            {
                new Dictionary<string, object>
                {
                    ["field"] = new Dictionary<string, string> { ["fieldPath"] = orderBy },
                    ["direction"] = "ASCENDING",
                },
            };
        }

        return structured;
    }

    private static Dictionary<string, object> ToFieldFilter(QueueClause clause)
    {
        var op = clause.Compare switch
        {
            QueueCompare.GreaterThan => "GREATER_THAN",
            QueueCompare.NotEqual => "NOT_EQUAL",
            _ => "EQUAL",
        };
        object value = clause.Compare switch
        {
            QueueCompare.IsNull => new Dictionary<string, object?> { ["nullValue"] = null },
            QueueCompare.GreaterThan => new Dictionary<string, string>
            {
                ["integerValue"] = (clause.Number ?? 0).ToString(CultureInfo.InvariantCulture),
            },
            _ => new Dictionary<string, string> { ["stringValue"] = clause.Text ?? string.Empty },
        };
        return new Dictionary<string, object>
        {
            ["fieldFilter"] = new Dictionary<string, object>
            {
                ["field"] = new Dictionary<string, string> { ["fieldPath"] = clause.Field },
                ["op"] = op,
                ["value"] = value,
            },
        };
    }

#if !DSC_ENGINE
    public static Query Apply(Query query, IReadOnlyList<QueueClause> clauses)
    {
        foreach (var clause in clauses)
        {
            query = clause.Compare switch
            {
                QueueCompare.Equal => query.WhereEqualTo(clause.Field, clause.Text),
                QueueCompare.IsNull => query.WhereEqualTo(clause.Field, null),
                QueueCompare.GreaterThan => query.WhereGreaterThan(clause.Field, clause.Number ?? 0),
                QueueCompare.NotEqual => query.WhereNotEqualTo(clause.Field, clause.Text ?? string.Empty),
                _ => query,
            };
        }

        return query;
    }
#endif
}
